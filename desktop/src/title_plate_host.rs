//! PT01 데이터 기반 타이틀 플레이트 호스트 — 생성·수정·삭제·저장·재열기,
//! 스키마 조회·검증·미리보기 해시, API/MCP/레시피 공용 실행기.
//!
//! State persists as an atomic sidecar (`store_dir/title_plate_state.json`).
//! Feature is off by default: an empty state has no active plate and therefore
//! does not touch existing previews or renders.

use montacut_ir::time::Fps;
use montacut_media::title_plate::{
    self, TITLE_PLATE_KIND, TITLE_PLATE_SIDECAR_SCHEMA, TITLE_PLATE_TEMPLATE_ID, TitlePlatePlate,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, Mutex};

pub const TITLE_PLATE_SIDECAR_FILENAME: &str = "title_plate_state.json";
pub const TITLE_PLATE_VERSION: u32 = 1;
pub const TITLE_PLATE_DEFAULT_WIDTH: u32 = 1920;
pub const TITLE_PLATE_DEFAULT_HEIGHT: u32 = 1080;
pub const TITLE_PLATE_DEFAULT_FPS: Fps = Fps { num: 30, den: 1 };

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitlePlateState {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default = "default_kind")]
    pub kind: String,
    #[serde(default = "default_schema")]
    pub schema: String,
    #[serde(default)]
    pub active_id: Option<String>,
    #[serde(default)]
    pub plates: Vec<TitlePlatePlate>,
}

fn default_version() -> u32 {
    TITLE_PLATE_VERSION
}
fn default_kind() -> String {
    TITLE_PLATE_KIND.into()
}
fn default_schema() -> String {
    TITLE_PLATE_SIDECAR_SCHEMA.into()
}

impl Default for TitlePlateState {
    fn default() -> Self {
        Self {
            version: TITLE_PLATE_VERSION,
            kind: default_kind(),
            schema: default_schema(),
            active_id: None,
            plates: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct TitlePlateError {
    pub code: String,
    pub message: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation: Option<Value>,
}

impl TitlePlateError {
    pub fn new(code: &str, message: impl Into<String>, path: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            path: path.into(),
            validation: None,
        }
    }
    pub fn with_validation(mut self, validation: Value) -> Self {
        self.validation = Some(validation);
        self
    }
}

fn err(code: &str, message: impl Into<String>, path: impl Into<String>) -> TitlePlateError {
    TitlePlateError::new(code, message, path)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    let digest = h.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn merge_json(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            for (k, v) in p {
                if let Some(existing) = b.get_mut(k) {
                    merge_json(existing, v);
                } else {
                    b.insert(k.clone(), v.clone());
                }
            }
        }
        (b, p) => *b = p.clone(),
    }
}

fn preserve_corrupt_sidecar(dir: &Path, path: &Path) {
    let base = dir.join("title_plate_state.corrupt.json");
    let mut target = base.clone();
    let mut n = 1u32;
    while target.exists() {
        target = dir.join(format!("title_plate_state.corrupt.{n}.json"));
        n += 1;
    }
    if let Err(e) = fs::copy(path, &target) {
        eprintln!(
            "[title_plate_host] failed to preserve corrupt sidecar {} -> {}: {e}",
            path.display(),
            target.display()
        );
    }
}

fn save_state_or_rollback(
    state: &mut TitlePlateState,
    prev: TitlePlateState,
    store_dir: Option<&Path>,
) -> Result<(), TitlePlateError> {
    match state.save_atomic(store_dir) {
        Ok(()) => Ok(()),
        Err(e) => {
            *state = prev;
            Err(err("TITLEPLATE_SAVE_FAILED", e, "$.store"))
        }
    }
}

/// Mirrors the title plate sidecar next to the project JSON so reopening the
/// project file restores the saved title state even when a fresh store is created.
fn mirrored_sidecar_filename(project_id: &str) -> String {
    let safe: String = project_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let safe = if safe.is_empty() { "project".to_string() } else { safe };
    format!("title_plate_state.{safe}.json")
}

pub fn mirror_title_plate_sidecar(
    store_dir: Option<&Path>,
    project_root: Option<&Path>,
    project_id: &str,
) -> Result<(), String> {
    let (Some(store), Some(root)) = (store_dir, project_root) else {
        return Ok(());
    };
    let src = store.join(TITLE_PLATE_SIDECAR_FILENAME);
    if !src.is_file() {
        return Ok(());
    }
    let name = mirrored_sidecar_filename(project_id);
    let dst = root.join(&name);
    if src == dst {
        return Ok(());
    }
    fs::create_dir_all(root).map_err(|e| format!("create project root: {e}"))?;
    let bytes = fs::read(&src).map_err(|e| format!("read title plate sidecar: {e}"))?;
    let tmp = root.join(format!(".{name}.tmp.{}", std::process::id()));
    fs::write(&tmp, &bytes).map_err(|e| format!("write mirrored sidecar: {e}"))?;
    fs::rename(&tmp, &dst).map_err(|e| format!("rename mirrored sidecar: {e}"))?;
    Ok(())
}

impl TitlePlateState {
    pub fn load_for_project(
        store_dir: Option<&Path>,
        project_root: Option<&Path>,
        project_id: &str,
    ) -> Self {
        if let Some(store) = store_dir {
            let store_sidecar = store.join(TITLE_PLATE_SIDECAR_FILENAME);
            if !store_sidecar.exists()
                && let Some(root) = project_root
            {
                let mirrored = root.join(mirrored_sidecar_filename(project_id));
                if mirrored.is_file() {
                    if let Err(e) = fs::create_dir_all(store)
                        .and_then(|_| fs::copy(&mirrored, &store_sidecar).map(|_| ()))
                    {
                        eprintln!(
                            "[title_plate_host] failed to copy mirrored sidecar {} -> {}: {e}",
                            mirrored.display(),
                            store_sidecar.display()
                        );
                    }
                }
            }
        }
        Self::load_from_store_dir(store_dir)
    }

    pub fn load_from_store_dir(store_dir: Option<&Path>) -> Self {
        let Some(dir) = store_dir else {
            return Self::default();
        };
        let path = dir.join(TITLE_PLATE_SIDECAR_FILENAME);
        if !path.exists() {
            return Self::default();
        }
        match fs::read(&path)
            .map_err(|e| e.to_string())
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).map_err(|e| e.to_string()))
        {
            Ok(v) if v.get("kind").and_then(|k| k.as_str()) == Some(TITLE_PLATE_KIND) => {
                match serde_json::from_value::<TitlePlateState>(v) {
                    Ok(mut state) => {
                        state.version = TITLE_PLATE_VERSION;
                        state.kind = default_kind();
                        state.schema = default_schema();
                        state.plates = state
                            .plates
                            .into_iter()
                            .map(|p| p.normalized())
                            .collect();
                        if let Some(active) = &state.active_id
                            && !state.plates.iter().any(|p| &p.id == active)
                        {
                            state.active_id = None;
                        }
                        state
                    }
                    Err(e) => {
                        eprintln!(
                            "[title_plate_host] failed to parse {}: {e}; preserving corrupt copy and starting empty",
                            path.display()
                        );
                        preserve_corrupt_sidecar(dir, &path);
                        Self::default()
                    }
                }
            }
            Ok(_) => {
                eprintln!(
                    "[title_plate_host] sidecar {} has unexpected kind; preserving copy and starting empty",
                    path.display()
                );
                preserve_corrupt_sidecar(dir, &path);
                Self::default()
            }
            Err(e) => {
                eprintln!(
                    "[title_plate_host] failed to read {}: {e}; preserving corrupt copy and starting empty",
                    path.display()
                );
                preserve_corrupt_sidecar(dir, &path);
                Self::default()
            }
        }
    }

    pub fn save_atomic(&self, store_dir: Option<&Path>) -> Result<(), String> {
        let Some(dir) = store_dir else {
            return Ok(());
        };
        fs::create_dir_all(dir).map_err(|e| format!("create store_dir: {e}"))?;
        let target = dir.join(TITLE_PLATE_SIDECAR_FILENAME);
        let tmp = dir.join(format!(
            ".{TITLE_PLATE_SIDECAR_FILENAME}.tmp.{}",
            std::process::id()
        ));
        let bytes = serde_json::to_vec_pretty(self)
            .map_err(|e| format!("serialize title plate state: {e}"))?;
        {
            let mut f = File::create(&tmp)
                .map_err(|e| format!("create tmp title plate state {}: {e}", tmp.display()))?;
            f.write_all(&bytes)
                .map_err(|e| format!("write tmp title plate state: {e}"))?;
            f.sync_all()
                .map_err(|e| format!("sync tmp title plate state: {e}"))?;
        }
        fs::rename(&tmp, &target)
            .map_err(|e| format!("rename {} -> {}: {e}", tmp.display(), target.display()))?;
        Ok(())
    }

    pub fn active_plate(&self) -> Option<TitlePlatePlate> {
        let id = self.active_id.as_deref()?;
        self.plates
            .iter()
            .find(|p| p.id == id && p.enabled)
            .cloned()
    }

    pub fn find(&self, id: &str) -> Option<&TitlePlatePlate> {
        self.plates.iter().find(|p| p.id == id)
    }

    /// Drops the active pointer if the saved active plate fails validation for
    /// the current project canvas; plate data itself is preserved.
    pub fn sanitize_active_for_canvas(&mut self, width: u32, height: u32) -> bool {
        let Some(active) = self.active_plate() else {
            return false;
        };
        let report = title_plate::validate_title_plate(&active, width, height, None);
        if !report.valid {
            self.active_id = None;
            false
        } else {
            true
        }
    }

    pub fn list_payload(&self) -> Value {
        json!({
            "ok": true,
            "state": self,
            "templates": title_plate::template_catalog(),
            "activeId": self.active_id,
            "activePlate": self.active_plate(),
            "layerEnabled": self.active_plate().is_some(),
            "featureEnabled": !self.plates.is_empty() && self.active_plate().is_some(),
        })
    }

    fn normalize_for_save(&mut self) {
        for p in &mut self.plates {
            *p = p.clone().normalized();
            if p.revision == 0 {
                p.revision = 1;
            }
        }
        if let Some(active) = &self.active_id
            && !self.plates.iter().any(|p| &p.id == active)
        {
            self.active_id = None;
        }
    }
}

pub fn sync_title_plate_layer(
    state: &TitlePlateState,
    layer: &Arc<Mutex<Option<TitlePlatePlate>>>,
) {
    let active = state.active_plate();
    if let Ok(mut guard) = layer.lock() {
        *guard = active;
    }
}

fn canonical_plate_json(plate: &TitlePlatePlate) -> Vec<u8> {
    serde_json::to_vec(plate).unwrap_or_default()
}

fn deterministic_plate_id(plate: &TitlePlatePlate) -> String {
    let mut copy = plate.clone();
    copy.id.clear();
    let bytes = canonical_plate_json(&copy);
    format!("tp_{}", &sha256_hex(&bytes)[..12])
}

fn plate_from_payload(payload: &Value) -> Result<TitlePlatePlate, TitlePlateError> {
    let value = payload.get("plate").cloned().unwrap_or_else(|| payload.clone());
    serde_json::from_value::<TitlePlatePlate>(value)
        .map(|p| p.normalized())
        .map_err(|e| err("TITLEPLATE_PAYLOAD_INVALID", format!("invalid title plate payload: {e}"), "$.plate"))
}

fn resolve_plate_for_read(
    state: &TitlePlateState,
    payload: &Value,
) -> Result<TitlePlatePlate, TitlePlateError> {
    if payload.get("plate").is_some() {
        return plate_from_payload(payload);
    }
    if let Some(id) = payload
        .get("id")
        .or_else(|| payload.get("templateInstanceId"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return state
            .find(id)
            .cloned()
            .ok_or_else(|| err("TITLEPLATE_NOT_FOUND", format!("title plate '{id}' not found"), "$.id"));
    }
    if let Some(active) = state.active_plate() {
        return Ok(active);
    }
    let mut plate = plate_from_payload(payload)?;
    if plate.id.is_empty() {
        plate.id = deterministic_plate_id(&plate);
    }
    Ok(plate)
}

fn canvas_from_payload(payload: &Value) -> (u32, u32) {
    let canvas = payload.get("canvas");
    let w = canvas
        .and_then(|c| c.get("width"))
        .or_else(|| payload.get("width"))
        .and_then(|v| v.as_u64())
        .unwrap_or(TITLE_PLATE_DEFAULT_WIDTH as u64)
        .min(4096) as u32;
    let h = canvas
        .and_then(|c| c.get("height"))
        .or_else(|| payload.get("height"))
        .and_then(|v| v.as_u64())
        .unwrap_or(TITLE_PLATE_DEFAULT_HEIGHT as u64)
        .min(4096) as u32;
    (w, h)
}

fn gcd_u64(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a.max(1)
}

fn fps_from_payload(payload: &Value) -> Fps {
    let fps = payload.get("fps");
    let raw_num = fps
        .and_then(|f| f.get("num"))
        .and_then(|v| v.as_u64())
        .unwrap_or(TITLE_PLATE_DEFAULT_FPS.num as u64);
    let raw_den = fps
        .and_then(|f| f.get("den"))
        .and_then(|v| v.as_u64())
        .unwrap_or(TITLE_PLATE_DEFAULT_FPS.den as u64);
    let (raw_num, raw_den) = if raw_num == 0 || raw_den == 0 {
        (TITLE_PLATE_DEFAULT_FPS.num as u64, TITLE_PLATE_DEFAULT_FPS.den as u64)
    } else {
        (raw_num, raw_den)
    };
    let g = gcd_u64(raw_num, raw_den);
    let num = ((raw_num / g).min(1_000_000)).max(1) as u32;
    let den = ((raw_den / g).min(1_000_000)).max(1) as u32;
    Fps { num, den }
}

pub fn describe_payload(payload: &Value) -> Result<Value, TitlePlateError> {
    let template_id = payload
        .get("templateId")
        .or_else(|| payload.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or(TITLE_PLATE_TEMPLATE_ID);
    let template = title_plate::describe_template(template_id).ok_or_else(|| {
        err(
            "TITLEPLATE_TEMPLATE_UNSUPPORTED",
            format!("unsupported template id '{template_id}'"),
            "$.templateId",
        )
    })?;
    Ok(json!({
        "ok": true,
        "templateId": template_id,
        "template": template,
        "templates": title_plate::template_catalog(),
    }))
}

pub fn validate_payload(state: &TitlePlateState, payload: &Value) -> Result<Value, TitlePlateError> {
    let plate = resolve_plate_for_read(state, payload)?;
    let (w, h) = canvas_from_payload(payload);
    let bg = payload.get("backgroundHex").and_then(|v| v.as_str());
    let report = title_plate::validate_title_plate(&plate, w, h, bg);
    let report_value = serde_json::to_value(&report).unwrap_or(Value::Null);
    Ok(json!({
        "ok": true,
        "valid": report.valid,
        "validation": report_value,
        "plate": plate,
    }))
}

fn downscale_rgba(src: &[u8], sw: u32, sh: u32, dw: u32, dh: u32) -> Vec<u8> {
    if dw == sw && dh == sh {
        return src.to_vec();
    }
    let sw = sw.max(1);
    let sh = sh.max(1);
    let mut out = vec![0u8; (dw as usize).saturating_mul(dh as usize).saturating_mul(4)];
    for dy in 0..dh {
        let y0 = (dy as u64 * sh as u64 / dh as u64) as u32;
        let y1 = ((((dy as u64 + 1) * sh as u64 + dh as u64 - 1) / dh as u64) as u32)
            .max(y0 + 1)
            .min(sh);
        for dx in 0..dw {
            let x0 = (dx as u64 * sw as u64 / dw as u64) as u32;
            let x1 = ((((dx as u64 + 1) * sw as u64 + dw as u64 - 1) / dw as u64) as u32)
                .max(x0 + 1)
                .min(sw);
            let mut sum = [0u64; 4];
            let mut count = 0u64;
            for y in y0..y1 {
                let row = (y as usize) * (sw as usize) * 4;
                for x in x0..x1 {
                    let i = row + (x as usize) * 4;
                    for c in 0..4 {
                        sum[c] += src[i + c] as u64;
                    }
                    count += 1;
                }
            }
            let o = ((dy as usize) * (dw as usize) + dx as usize) * 4;
            let c = count.max(1);
            for k in 0..4 {
                out[o + k] = (sum[k] / c) as u8;
            }
        }
    }
    out
}

fn preview_fit_dims(sw: u32, sh: u32, max_w: Option<u32>, max_h: Option<u32>) -> (u32, u32) {
    let sw = sw.max(1);
    let sh = sh.max(1);
    let cap_w = max_w.filter(|v| *v > 0).map(|v| v.min(sw)).unwrap_or(sw);
    let cap_h = max_h.filter(|v| *v > 0).map(|v| v.min(sh)).unwrap_or(sh);
    if cap_w >= sw && cap_h >= sh {
        return (sw, sh);
    }
    let scale = (cap_w as f64 / sw as f64).min(cap_h as f64 / sh as f64);
    let w = ((sw as f64 * scale).round() as u32).clamp(1, sw);
    let h = ((sh as f64 * scale).round() as u32).clamp(1, sh);
    (w, h)
}

pub fn preview_payload(state: &TitlePlateState, payload: &Value) -> Result<Value, TitlePlateError> {
    let plate = resolve_plate_for_read(state, payload)?;
    let (w, h) = canvas_from_payload(payload);
    let fps = fps_from_payload(payload);
    let frame_idx = payload
        .get("frame")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let report = title_plate::validate_title_plate(&plate, w, h, payload.get("backgroundHex").and_then(|v| v.as_str()));
    if !report.valid {
        return Err(err(
            "TITLEPLATE_INVALID",
            format!(
                "title plate validation failed: {}",
                report
                    .errors
                    .iter()
                    .map(|e| e.message.as_str())
                    .collect::<Vec<_>>()
                    .join(" · ")
            ),
            "$.plate",
        )
        .with_validation(serde_json::to_value(&report).unwrap_or(Value::Null)));
    }
    let frame = title_plate::render_title_plate_frame(&plate, frame_idx, w, h, fps)
        .map_err(|e| err("TITLEPLATE_RENDER_FAILED", e, "$.frame"))?;
    // Optional preview-sized PNG (same shared full-res render, deterministic
    // box downscale) so the editor overlay is displayed at the same preview
    // resolution as the base preview frame instead of a heavily downscaled
    // 1920 PNG. Full-res rgba/draw-list hashes stay untouched for parity.
    let max_w = payload
        .get("maxWidth")
        .or_else(|| payload.get("max_width"))
        .and_then(|v| v.as_u64())
        .map(|v| v as u32);
    let max_h = payload
        .get("maxHeight")
        .or_else(|| payload.get("max_height"))
        .and_then(|v| v.as_u64())
        .map(|v| v as u32);
    let (png_w, png_h) = preview_fit_dims(w, h, max_w, max_h);
    let png_bytes = if png_w != w || png_h != h {
        let scaled = downscale_rgba(&frame.rgba, w, h, png_w, png_h);
        montacut_media::subtitle_png::encode_rgba_png(png_w, png_h, &scaled)
            .map_err(|e| err("TITLEPLATE_RENDER_FAILED", e, "$.frame"))?
    } else {
        frame.png_bytes.clone()
    };
    let png_sha256 = if png_w == w && png_h == h {
        frame.png_sha256.clone()
    } else {
        let mut hsh = Sha256::new();
        hsh.update(&png_bytes);
        format!("{:x}", hsh.finalize())
    };
    let png_base64 = {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(&png_bytes)
    };
    Ok(json!({
        "ok": true,
        "frame": frame.frame,
        "active": frame.active,
        "alpha": frame.alpha,
        "offsetYPx": frame.offset_y_px,
        "rgbaSha256": frame.rgba_sha256,
        "drawListHash": frame.draw_list_hash,
        "pngSha256": png_sha256,
        "pngWidth": png_w,
        "pngHeight": png_h,
        "pngBase64": png_base64,
        "box": frame.bbox,
        "lines": frame.lines,
        "font": {
            "id": frame.font_id,
            "path": frame.font_path,
            "sha256": frame.font_sha256,
        },
        "validation": serde_json::to_value(&report).unwrap_or(Value::Null),
        "plate": plate,
    }))
}

pub fn hashes_payload(state: &TitlePlateState, payload: &Value) -> Result<Value, TitlePlateError> {
    let plate = resolve_plate_for_read(state, payload)?;
    let (w, h) = canvas_from_payload(payload);
    let fps = fps_from_payload(payload);
    let report = title_plate::validate_title_plate(
        &plate,
        w,
        h,
        payload.get("backgroundHex").and_then(|v| v.as_str()),
    );
    if !report.valid {
        return Err(err(
            "TITLEPLATE_INVALID",
            format!(
                "title plate validation failed: {}",
                report
                    .errors
                    .iter()
                    .map(|e| e.message.as_str())
                    .collect::<Vec<_>>()
                    .join(" · ")
            ),
            "$.plate",
        )
        .with_validation(serde_json::to_value(&report).unwrap_or(Value::Null)));
    }
    let frames: Vec<i64> = payload
        .get("frames")
        .and_then(|v| v.as_array())
        .map(|a| a.iter().filter_map(|v| v.as_i64()).collect())
        .unwrap_or_else(|| {
            let start = plate.animation.start_frame;
            let end = plate.animation_end_frame_exclusive();
            (start..end).collect()
        });
    if frames.len() > 1024 {
        return Err(err(
            "TITLEPLATE_HASHES_TOO_MANY",
            format!("hashes frames must be <= 1024, got {}", frames.len()),
            "$.frames",
        ));
    }
    let mut out = Vec::with_capacity(frames.len());
    for f in frames {
        let frame = title_plate::render_title_plate_frame_rgba(&plate, f, w, h, fps)
            .map_err(|e| err("TITLEPLATE_RENDER_FAILED", e, "$.frames"))?;
        out.push(json!({
            "frame": frame.frame,
            "active": frame.active,
            "alpha": frame.alpha,
            "offsetYPx": frame.offset_y_px,
            "rgbaSha256": frame.rgba_sha256,
            "drawListHash": frame.draw_list_hash,
            "box": frame.bbox,
            "lines": frame.lines,
        }));
    }
    Ok(json!({
        "ok": true,
        "frames": out,
        "canvas": {"width": w, "height": h},
        "fps": {"num": fps.num, "den": fps.den},
    }))
}

pub fn create_payload(
    state: &mut TitlePlateState,
    payload: &Value,
    store_dir: Option<&Path>,
) -> Result<Value, TitlePlateError> {
    let mut plate = plate_from_payload(payload)?;
    if plate.id.trim().is_empty()
        && let Some(top_id) = payload.get("id").and_then(|v| v.as_str())
    {
        plate.id = top_id.trim().to_string();
    }
    if plate.id.trim().is_empty() {
        plate.id = deterministic_plate_id(&plate);
    } else {
        plate.id = plate.id.trim().to_string();
    }
    if state.plates.iter().any(|p| p.id == plate.id) {
        return Err(err(
            "TITLEPLATE_DUPLICATE_ID",
            format!("title plate '{}' already exists", plate.id),
            "$.id",
        ));
    }
    if plate.source.trim().is_empty() {
        plate.source = payload
            .get("source")
            .and_then(|v| v.as_str())
            .unwrap_or("api")
            .to_string();
    }
    if let Some(bg) = payload.get("backgroundHex").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        plate.style.contrast_background_hex = bg.to_string();
    }
    plate.revision = 1;
    let (w, h) = canvas_from_payload(payload);
    let report = title_plate::validate_title_plate(&plate, w, h, payload.get("backgroundHex").and_then(|v| v.as_str()));
    let report_value = serde_json::to_value(&report).unwrap_or(Value::Null);
    if !report.valid {
        return Err(err(
            "TITLEPLATE_INVALID",
            format!(
                "title plate validation failed: {}",
                report
                    .errors
                    .iter()
                    .map(|e| e.message.as_str())
                    .collect::<Vec<_>>()
                    .join(" · ")
            ),
            "$.plate",
        )
        .with_validation(report_value));
    }
    let prev = state.clone();
    state.plates.push(plate.clone());
    state.active_id = Some(plate.id.clone());
    state.normalize_for_save();
    save_state_or_rollback(state, prev, store_dir)?;
    Ok(json!({
        "ok": true,
        "plate": plate,
        "state": state,
        "validation": report_value,
        "activeId": state.active_id,
        "layerEnabled": state.active_plate().is_some(),
        "templates": title_plate::template_catalog(),
    }))
}

pub fn update_payload(
    state: &mut TitlePlateState,
    payload: &Value,
    store_dir: Option<&Path>,
) -> Result<Value, TitlePlateError> {
    let id = payload
        .get("id")
        .and_then(|v| v.as_str())
        .or_else(|| payload.get("plate").and_then(|p| p.get("id")).and_then(|v| v.as_str()))
        .ok_or_else(|| err("TITLEPLATE_ID_REQUIRED", "update requires id", "$.id"))?
        .trim()
        .to_string();
    let idx = state
        .plates
        .iter()
        .position(|p| p.id == id)
        .ok_or_else(|| err("TITLEPLATE_NOT_FOUND", format!("title plate '{id}' not found"), "$.id"))?;
    let existing = state.plates[idx].clone();
    let mut base = serde_json::to_value(&existing).unwrap_or(Value::Null);
    let patch = if let Some(plate) = payload.get("plate") {
        // Full replacement keeps the path id authoritative.
        let mut v = plate.clone();
        if let Some(obj) = v.as_object_mut() {
            obj.insert("id".into(), json!(id));
        }
        v
    } else {
        let mut v = payload.clone();
        if let Some(obj) = v.as_object_mut() {
            obj.remove("action");
            obj.remove("id");
        }
        v
    };
    merge_json(&mut base, &patch);
    if let Some(obj) = base.as_object_mut() {
        obj.insert("id".into(), json!(id));
        obj.insert("revision".into(), json!(existing.revision.saturating_add(1)));
    }
    let mut plate: TitlePlatePlate = serde_json::from_value(base)
        .map_err(|e| err("TITLEPLATE_PAYLOAD_INVALID", format!("invalid title plate patch: {e}"), "$.plate"))?;
    plate = plate.normalized();
    if plate.source.trim().is_empty() {
        plate.source = existing.source.clone();
    }
    if let Some(bg) = payload.get("backgroundHex").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
        plate.style.contrast_background_hex = bg.to_string();
    }
    let (w, h) = canvas_from_payload(payload);
    let report = title_plate::validate_title_plate(&plate, w, h, payload.get("backgroundHex").and_then(|v| v.as_str()));
    let report_value = serde_json::to_value(&report).unwrap_or(Value::Null);
    if !report.valid {
        return Err(err(
            "TITLEPLATE_INVALID",
            format!(
                "title plate validation failed: {}",
                report
                    .errors
                    .iter()
                    .map(|e| e.message.as_str())
                    .collect::<Vec<_>>()
                    .join(" · ")
            ),
            "$.plate",
        )
        .with_validation(report_value));
    }
    let prev = state.clone();
    state.plates[idx] = plate.clone();
    state.normalize_for_save();
    save_state_or_rollback(state, prev, store_dir)?;
    Ok(json!({
        "ok": true,
        "plate": plate,
        "state": state,
        "validation": report_value,
        "activeId": state.active_id,
        "layerEnabled": state.active_plate().is_some(),
    }))
}

pub fn remove_payload(
    state: &mut TitlePlateState,
    payload: &Value,
    store_dir: Option<&Path>,
) -> Result<Value, TitlePlateError> {
    let id = payload
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| err("TITLEPLATE_ID_REQUIRED", "remove requires id", "$.id"))?
        .trim()
        .to_string();
    let idx = state
        .plates
        .iter()
        .position(|p| p.id == id)
        .ok_or_else(|| err("TITLEPLATE_NOT_FOUND", format!("title plate '{id}' not found"), "$.id"))?;
    let prev = state.clone();
    state.plates.remove(idx);
    if state.active_id.as_deref() == Some(id.as_str()) {
        state.active_id = state
            .plates
            .iter()
            .find(|p| p.enabled)
            .map(|p| p.id.clone());
    }
    save_state_or_rollback(state, prev, store_dir)?;
    Ok(json!({
        "ok": true,
        "removedId": id,
        "state": state,
        "activeId": state.active_id,
        "layerEnabled": state.active_plate().is_some(),
    }))
}

pub fn activate_payload(
    state: &mut TitlePlateState,
    payload: &Value,
    store_dir: Option<&Path>,
) -> Result<Value, TitlePlateError> {
    let prev = state.clone();
    if payload.get("enabled").and_then(|v| v.as_bool()) == Some(false) {
        state.active_id = None;
    } else if payload.get("id").is_none_or(|v| v.is_null()) {
        state.active_id = None;
    } else {
        let id = payload
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let Some(plate) = state.plates.iter().find(|p| p.id == id).cloned() else {
            return Err(err("TITLEPLATE_NOT_FOUND", format!("title plate '{id}' not found"), "$.id"));
        };
        let (w, h) = canvas_from_payload(payload);
        let report = title_plate::validate_title_plate(&plate, w, h, None);
        if !report.valid {
            return Err(err(
                "TITLEPLATE_INVALID",
                format!(
                    "title plate validation failed: {}",
                    report
                        .errors
                        .iter()
                        .map(|e| e.message.as_str())
                        .collect::<Vec<_>>()
                        .join(" · ")
                ),
                "$.id",
            )
            .with_validation(serde_json::to_value(&report).unwrap_or(Value::Null)));
        }
        state.active_id = Some(id);
    }
    save_state_or_rollback(state, prev, store_dir)?;
    Ok(json!({
        "ok": true,
        "state": state,
        "activeId": state.active_id,
        "activePlate": state.active_plate(),
        "layerEnabled": state.active_plate().is_some(),
    }))
}

pub fn save_payload(
    state: &TitlePlateState,
    store_dir: Option<&Path>,
) -> Result<Value, TitlePlateError> {
    state
        .save_atomic(store_dir)
        .map_err(|e| err("TITLEPLATE_SAVE_FAILED", e, "$.store"))?;
    Ok(json!({
        "ok": true,
        "saved": store_dir.is_some(),
        "state": state,
    }))
}

/// Executes a single title-plate action. `render` is handled by the server
/// because it needs the render host + compositor; this function covers the
/// stateful/stateless template actions.
pub fn execute_action(
    state: &mut TitlePlateState,
    payload: &Value,
    store_dir: Option<&Path>,
) -> Result<Value, TitlePlateError> {
    let action = payload
        .get("action")
        .and_then(|v| v.as_str())
        .unwrap_or("list");
    match action {
        "list" | "state" => Ok(state.list_payload()),
        "describe" | "schema" => describe_payload(payload),
        "validate" | "check" => validate_payload(state, payload),
        "create" | "add" => create_payload(state, payload, store_dir),
        "update" | "revise" => update_payload(state, payload, store_dir),
        "remove" | "delete" => remove_payload(state, payload, store_dir),
        "activate" | "set_active" => activate_payload(state, payload, store_dir),
        "preview" => preview_payload(state, payload),
        "hashes" | "frame_hashes" => hashes_payload(state, payload),
        "save" => save_payload(state, store_dir),
        "reopen" | "reload" => {
            *state = TitlePlateState::load_from_store_dir(store_dir);
            Ok(state.list_payload())
        }
        other => Err(err(
            "TITLEPLATE_ACTION_UNSUPPORTED",
            format!("unsupported title plate action '{other}'"),
            "$.action",
        )),
    }
}

/// AI recipe runner: ordered steps executed against the live state; each step
/// result (including schema/validation/preview hashes) is returned.
pub fn run_recipe(
    state: &mut TitlePlateState,
    recipe: &Value,
    store_dir: Option<&Path>,
) -> Result<Value, TitlePlateError> {
    let steps = recipe
        .get("steps")
        .and_then(|v| v.as_array())
        .cloned()
        .ok_or_else(|| err("TITLEPLATE_RECIPE_INVALID", "recipe requires steps array", "$.steps"))?;
    if steps.is_empty() {
        return Err(err("TITLEPLATE_RECIPE_INVALID", "recipe steps must not be empty", "$.steps"));
    }
    let mut results = Vec::with_capacity(steps.len());
    for (i, step) in steps.iter().enumerate() {
        let op = step
            .get("op")
            .or_else(|| step.get("action"))
            .and_then(|v| v.as_str())
            .unwrap_or("list");
        let mut payload = step.clone();
        if let Some(obj) = payload.as_object_mut() {
            obj.insert("action".into(), json!(op));
        }
        let result = execute_action(state, &payload, store_dir).map_err(|mut e| {
            e.path = if e.path == "$" {
                format!("$.steps[{i}]")
            } else {
                format!("$.steps[{i}].{}", e.path.trim_start_matches("$."))
            };
            e
        })?;
        let step_ok = if matches!(op, "validate" | "check") {
            result.get("valid").and_then(|v| v.as_bool()).unwrap_or(false)
        } else {
            result.get("ok").and_then(|v| v.as_bool()).unwrap_or(true)
        };
        results.push(json!({
            "step": i,
            "op": op,
            "ok": step_ok,
            "result": result,
        }));
        if !step_ok {
            break;
        }
    }
    let recipe_ok = results
        .iter()
        .all(|r| r.get("ok").and_then(|v| v.as_bool()) == Some(true));
    Ok(json!({
        "ok": recipe_ok,
        "recipeId": recipe.get("recipeId").cloned().unwrap_or(Value::Null),
        "steps": results,
        "state": state,
        "activeId": state.active_id,
        "layerEnabled": state.active_plate().is_some(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "montacut-titleplate-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn create_payload_json() -> Value {
        json!({
            "action": "create",
            "id": "pt_wedding_test",
            "templateId": TITLE_PLATE_TEMPLATE_ID,
            "name": "웨딩 타이틀",
            "language": "ko",
            "fields": {"groomName": "김민준", "brideName": "이서연", "date": "2027-05-22"},
            "style": {"fontSizePx": 72, "color": "#ffffff", "position": {"x": 0.5, "y": 0.44}},
            "animation": {"startFrame": 0, "durationFrames": 150, "fadeInFrames": 15, "fadeOutFrames": 15, "moveFromYPx": 24, "moveOutYPx": 0},
            "canvas": {"width": 1920, "height": 1080}
        })
    }

    #[test]
    fn create_update_remove_and_sidecar_roundtrip() {
        let dir = tmp_dir("roundtrip");
        let mut state = TitlePlateState::default();
        let resp = create_payload(&mut state, &create_payload_json(), Some(&dir)).unwrap();
        assert_eq!(resp["ok"], true);
        assert_eq!(resp["plate"]["id"], "pt_wedding_test");
        assert!(dir.join(TITLE_PLATE_SIDECAR_FILENAME).is_file());

        let loaded = TitlePlateState::load_from_store_dir(Some(&dir));
        assert_eq!(loaded.plates.len(), 1);
        assert_eq!(loaded.active_plate().unwrap().fields.groom_name, "김민준");

        let upd = update_payload(
            &mut state,
            &json!({"id": "pt_wedding_test", "fields": {"groomName": "김철수"}, "canvas": {"width": 1920, "height": 1080}}),
            Some(&dir),
        )
        .unwrap();
        assert_eq!(upd["plate"]["fields"]["groomName"], "김철수");
        assert_eq!(upd["plate"]["fields"]["brideName"], "이서연");
        assert_eq!(upd["plate"]["revision"], 2);

        let prev = preview_payload(&state, &json!({"id": "pt_wedding_test", "frame": 7})).unwrap();
        let prev2 = preview_payload(&state, &json!({"id": "pt_wedding_test", "frame": 7})).unwrap();
        assert_eq!(prev["rgbaSha256"], prev2["rgbaSha256"]);
        assert_eq!(prev["active"], true);

        let removed = remove_payload(&mut state, &json!({"id": "pt_wedding_test"}), Some(&dir)).unwrap();
        assert_eq!(removed["state"]["plates"].as_array().unwrap().len(), 0);
        assert_eq!(state.active_plate(), None);
    }

    #[test]
    fn activate_and_load_validation_guard_are_enforced() {
        let dir = tmp_dir("activate_guard");
        let mut state = TitlePlateState::default();
        let payload = json!({
            "action": "create", "id": "small_plate", "source": "api",
            "templateId": TITLE_PLATE_TEMPLATE_ID,
            "fields": {"groomName": "김민준", "brideName": "이서연", "date": "2027-05-22"},
            "style": {"fontSizePx": 30, "color": "#ffffff", "position": {"x": 0.5, "y": 0.44}},
            "canvas": {"width": 1920, "height": 1080}
        });
        create_payload(&mut state, &payload, Some(&dir)).unwrap();
        let err = activate_payload(&mut state, &json!({"id": "small_plate", "canvas": {"width": 1080, "height": 1920}}), Some(&dir)).unwrap_err();
        assert_eq!(err.code, "TITLEPLATE_INVALID");
        // Simulate a tampered sidecar active pointer; sanitize drops it for portrait.
        state.active_id = Some("small_plate".into());
        assert!(!state.sanitize_active_for_canvas(1080, 1920));
        assert_eq!(state.active_id, None);
        state.active_id = Some("small_plate".into());
        assert!(state.sanitize_active_for_canvas(1920, 1080));
    }

    #[test]
    fn recipe_stops_after_failed_validate_step() {
        let dir = tmp_dir("recipe_stop");
        let mut state = TitlePlateState::default();
        let recipe = json!({
            "recipeId": "stop-after-invalid",
            "steps": [
                {"op": "validate", "plate": {
                    "templateId": TITLE_PLATE_TEMPLATE_ID,
                    "language": "ko",
                    "fields": {"groomName": "", "brideName": "이서연", "date": "2027-05-22"}
                }},
                {"op": "create", "id": "should_not_exist", "plate": {
                    "templateId": TITLE_PLATE_TEMPLATE_ID,
                    "language": "ko",
                    "fields": {"groomName": "김민준", "brideName": "이서연", "date": "2027-05-22"}
                }}
            ]
        });
        let out = run_recipe(&mut state, &recipe, Some(&dir)).unwrap();
        assert_eq!(out["ok"], false);
        assert_eq!(out["steps"].as_array().unwrap().len(), 1);
        assert!(state.plates.is_empty());
    }

    #[test]
    fn preview_rejects_invalid_plate_and_update_preserves_omitted_sync() {
        let dir = tmp_dir("preview_invalid");
        let mut state = TitlePlateState::default();
        let bad = json!({
            "action": "preview",
            "plate": {
                "templateId": TITLE_PLATE_TEMPLATE_ID,
                "language": "ko",
                "fields": {"groomName": "", "brideName": "이서연", "date": "2027-05-22"}
            }
        });
        let err = preview_payload(&state, &bad).unwrap_err();
        assert_eq!(err.code, "TITLEPLATE_INVALID");
        assert!(err.validation.is_some());

        let mut payload = create_payload_json();
        payload["hooks"] = json!({
            "copyReview": {"status": "approved"},
            "sync": {
                "beat": {"enabled": true, "bpm": 120.0, "offsetFrames": 0, "markers": [0, 15]},
                "lyrics": {"enabled": true, "language": "ko", "highlight": "syllable",
                    "syllables": [{"text": "우리", "startFrame": 0, "endFrame": 15}]}
            }
        });
        create_payload(&mut state, &payload, Some(&dir)).unwrap();
        update_payload(&mut state, &json!({"id": "pt_wedding_test", "fields": {"date": "2027-05-23"}}), Some(&dir)).unwrap();
        let plate = state.find("pt_wedding_test").unwrap();
        assert_eq!(plate.hooks.sync.beat.enabled, true);
        assert_eq!(plate.hooks.sync.beat.markers, vec![0, 15]);
        assert_eq!(plate.hooks.sync.lyrics.syllables.len(), 1);
    }

    #[test]
    fn rational_fps_is_normalized_to_lowest_terms() {
        let a = fps_from_payload(&json!({"fps": {"num": 60, "den": 2}}));
        let b = fps_from_payload(&json!({"fps": {"num": 30, "den": 1}}));
        let c = fps_from_payload(&json!({"fps": {"num": 30000, "den": 1001}}));
        assert_eq!(a, Fps { num: 30, den: 1 });
        assert_eq!(a, b);
        assert_eq!(c, Fps { num: 30000, den: 1001 });
        let big = fps_from_payload(&json!({"fps": {"num": 2000000, "den": 100000}}));
        assert_eq!(big, Fps { num: 20, den: 1 });
        let zero = fps_from_payload(&json!({"fps": {"num": 30, "den": 0}}));
        assert_eq!(zero, Fps { num: 30, den: 1 });
    }

    #[test]
    fn corrupt_sidecar_is_preserved_and_save_failure_rolls_back() {
        let dir = tmp_dir("corrupt");
        fs::write(dir.join(TITLE_PLATE_SIDECAR_FILENAME), "{not json").unwrap();
        let state = TitlePlateState::load_from_store_dir(Some(&dir));
        assert!(state.plates.is_empty());
        let backup = dir.join("title_plate_state.corrupt.json");
        assert!(backup.is_file(), "corrupt sidecar must be preserved");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "{not json");

        // Save failure must not leave mutated in-memory state.
        let bad_store = dir.join("not-a-dir");
        fs::write(&bad_store, "x").unwrap();
        let mut state = TitlePlateState::default();
        let err = create_payload(&mut state, &create_payload_json(), Some(&bad_store)).unwrap_err();
        assert_eq!(err.code, "TITLEPLATE_SAVE_FAILED");
        assert!(state.plates.is_empty());
        assert_eq!(state.active_id, None);
    }

    #[test]
    fn default_state_is_disabled_and_recipe_runs_steps() {
        let dir = tmp_dir("recipe");
        let mut state = TitlePlateState::default();
        assert!(state.active_plate().is_none());
        let recipe = json!({
            "recipeId": "pt01-recipe-create",
            "steps": [
                {"op": "describe", "templateId": TITLE_PLATE_TEMPLATE_ID},
                {"op": "validate", "plate": {
                    "templateId": TITLE_PLATE_TEMPLATE_ID,
                    "language": "ko",
                    "fields": {"groomName": "김민준", "brideName": "이서연", "date": "2027-05-22"}
                }},
                {"op": "create", "id": "pt_recipe", "plate": {
                    "templateId": TITLE_PLATE_TEMPLATE_ID,
                    "name": "레시피 타이틀",
                    "language": "ko",
                    "fields": {"groomName": "김민준", "brideName": "이서연", "date": "2027-05-22"},
                    "hooks": {"copyReview": {"status": "approved"}}
                }, "source": "recipe"},
                {"op": "preview", "id": "pt_recipe", "frame": 75}
            ]
        });
        let out = run_recipe(&mut state, &recipe, Some(&dir)).unwrap();
        assert_eq!(out["ok"], true);
        assert_eq!(out["steps"].as_array().unwrap().len(), 4);
        assert_eq!(out["state"]["plates"].as_array().unwrap().len(), 1);
        assert_eq!(state.active_plate().unwrap().id, "pt_recipe");
    }
}
