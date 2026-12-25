//! Montacut W2 wedding M1 recipe host — mood lookbook (2x2), 141s/26-slot skeleton,
//! 3-color beat markers, ±4f magnetic cut-point snap, manifest placement and
//! API/MCP/recipe contract. State persists as an atomic sidecar (`store_dir/wedding_state.json`).

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

pub const WEDDING_KIND: &str = "montacut.wedding";
pub const WEDDING_VERSION: u32 = 1;
pub const WEDDING_SIDECAR_FILENAME: &str = "wedding_state.json";
pub const WEDDING_SIDECAR_SCHEMA: &str = "montacut-wedding-sidecar/0.1.0";
pub const SNAP_TOLERANCE_FRAMES: i64 = 4;

pub const OUTPUT_WIDTH: i64 = 1920;
pub const OUTPUT_HEIGHT: i64 = 1080;
pub const OUTPUT_FPS: i64 = 24;
pub const MAIN_SECONDS: i64 = 135;
pub const LEADER_SECONDS: i64 = 3;
pub const TOTAL_SECONDS: i64 = 141;
pub const MAIN_FRAMES: i64 = 3240;
pub const LEADER_FRAMES: i64 = 72;
pub const TOTAL_FRAMES: i64 = 3384;

pub const STRUCTURAL_SLOTS: [&str; 5] = ["S05", "S11", "S15", "S20", "S24"];
pub const CARD_SLOTS: [&str; 2] = ["S01", "S26"];
pub const SLOT_DURATIONS: [i64; 26] = [
    120, 132, 126, 138, // opening
    132, 126, 120, 132, 126, 132, 120, 126, 132, 126, // narrative
    114, 108, 120, 114, 108, 120, 114, 108, // climax
    126, 132, 132, 156, // ending
];
pub const VIDEO_SLOTS: [i64; 8] = [2, 5, 8, 11, 14, 17, 20, 23];

#[derive(Debug, Clone, Serialize)]
pub struct WeddingError {
    pub code: String,
    pub message: String,
    pub path: String,
}

impl WeddingError {
    pub fn new(code: &str, message: impl Into<String>, path: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            path: path.into(),
        }
    }
}

fn err(code: &str, message: impl Into<String>, path: impl Into<String>) -> WeddingError {
    WeddingError::new(code, message, path)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(transparent)]
pub struct WeddingState(pub Value);

pub struct WeddingOutcome {
    pub state: WeddingState,
    pub workflow_cuts: Option<Vec<Value>>,
    pub reset_workflow: bool,
}

fn pad2(n: usize) -> String {
    format!("{n:02}")
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
            out.push(c);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn make_slot_thumb(slot_id: &str, kind: &str, index: i64) -> String {
    let hue = (index * 37 + 20).rem_euclid(360);
    let label = match kind {
        "video" => "VIDEO",
        "card" => "CARD",
        _ => "PHOTO",
    };
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"160\" height=\"90\"><rect width=\"160\" height=\"90\" fill=\"hsl({hue} 34% 26%)\"/><rect x=\"6\" y=\"6\" width=\"148\" height=\"78\" fill=\"none\" stroke=\"rgba(255,255,255,.5)\" stroke-width=\"2\"/><text x=\"12\" y=\"26\" font-family=\"sans-serif\" font-size=\"13\" fill=\"#fff\">{slot_id}</text><text x=\"12\" y=\"78\" font-family=\"sans-serif\" font-size=\"11\" fill=\"rgba(255,255,255,.8)\">{label}</text></svg>"
    );
    format!("data:image/svg+xml;charset=utf-8,{}", url_encode(&svg))
}

fn fine_tune_ranges() -> Value {
    json!({
        "warmth": [0, 1],
        "contrast": [0, 1],
        "grain": [0, 1],
        "transitionSoftness": [0, 1],
    })
}

fn mood_entry(
    id: &str,
    name: &str,
    name_en: &str,
    avg: f64,
    implemented: bool,
    status: &str,
    desc: &str,
    palette: [&str; 4],
    transition: &str,
    color_profile: &str,
    heading: &str,
    body: &str,
    tracking: f64,
    defaults: [f64; 4],
) -> Value {
    json!({
        "id": id,
        "name": name,
        "nameEn": name_en,
        "avgCutSeconds": avg,
        "implemented": implemented,
        "statusLabel": status,
        "description": desc,
        "palette": palette,
        "spec": {
            "fps": OUTPUT_FPS,
            "width": OUTPUT_WIDTH,
            "height": OUTPUT_HEIGHT,
            "mainSeconds": MAIN_SECONDS,
            "blackLeaderSeconds": LEADER_SECONDS,
            "totalSeconds": TOTAL_SECONDS,
            "avgCutSeconds": avg,
            "slotCount": 26,
            "mediaSlotCount": 24,
            "cardSlotCount": 2,
            "acts": { "opening": 4, "narrative": 10, "climax": 8, "ending": 4 },
            "transitionStyle": transition,
            "beatSync": "downbeat",
            "colorProfile": color_profile,
            "typography": { "heading": heading, "body": body, "tracking": tracking },
            "snapToleranceFrames": SNAP_TOLERANCE_FRAMES,
        },
        "fineTuneDefaults": {
            "warmth": defaults[0],
            "contrast": defaults[1],
            "grain": defaults[2],
            "transitionSoftness": defaults[3],
        },
        "fineTuneRanges": fine_tune_ranges(),
    })
}

pub fn moods() -> Vec<Value> {
    vec![
        mood_entry(
            "M1", "에디토리얼 클래식", "Editorial Classic", 5.2, true, "M1 풀 구현",
            "135초 26슬롯 · 다운비트 컷 · 여유 있는 에디토리얼 호흡",
            ["#f7f1e8", "#c9a27e", "#2b2a28", "#7d8f7b"], "soft-cut", "editorial-classic",
            "Editorial Serif", "Humanist Sans", 0.08, [0.5, 0.5, 0.3, 0.5],
        ),
        mood_entry(
            "M2", "필름 시네마틱", "Film Cinematic", 4.8, false, "규격 데이터",
            "필름 그레인 · 시네마틱 컬러 · 4.8초 평균 컷",
            ["#1d2228", "#3f4b56", "#d6b98c", "#8b6f55"], "film-dissolve", "film-cinematic",
            "Cinematic Serif", "Neo Grotesk", 0.04, [0.55, 0.6, 0.55, 0.45],
        ),
        mood_entry(
            "M3", "미니멀 모던", "Minimal Modern", 4.3, false, "규격 데이터",
            "여백 중심 · 절제된 컷 · 4.3초 평균 컷",
            ["#ffffff", "#e8e8e8", "#1a1a1a", "#b9b9b9"], "hard-cut", "minimal-modern",
            "Modern Sans", "Modern Sans", 0.02, [0.4, 0.45, 0.15, 0.3],
        ),
        mood_entry(
            "M4", "웜 보태니컬", "Warm Botanical", 4.0, false, "규격 데이터",
            "웜 톤 · 보태니컬 텍스처 · 4.0초 평균 컷",
            ["#f5ead9", "#c68b59", "#5f6f52", "#a3b18a"], "soft-cut", "warm-botanical",
            "Botanical Serif", "Warm Sans", 0.06, [0.65, 0.45, 0.35, 0.55],
        ),
    ]
}

pub fn get_mood(id: &str) -> Option<Value> {
    moods().into_iter().find(|m| m.get("id").and_then(|v| v.as_str()) == Some(id))
}

fn mood_spec_lock(id: &str) -> Value {
    let mood = get_mood(id).unwrap_or_else(|| get_mood("M1").unwrap());
    json!({
        "moodId": id,
        "lockedRatio": 0.8,
        "adjustableRatio": 0.2,
        "locked": true,
        "lockedSpec": mood.get("spec").cloned().unwrap_or(Value::Null),
        "adjustableKeys": ["warmth", "contrast", "grain", "transitionSoftness"],
        "badge": "규격 80% 잠금 · 미세조정 20%",
    })
}

fn mood_brief(mood: &Value) -> Value {
    json!({
        "id": mood.get("id"),
        "name": mood.get("name"),
        "nameEn": mood.get("nameEn"),
        "avgCutSeconds": mood.get("avgCutSeconds"),
        "implemented": mood.get("implemented"),
        "statusLabel": mood.get("statusLabel"),
    })
}

fn marker_legend() -> Value {
    json!([
        { "type": "downbeat", "label": "다운비트", "color": "#f2a33c" },
        { "type": "structural", "label": "구조 전환", "color": "#a78bfa" },
        { "type": "subtitle", "label": "자막 인아웃", "color": "#7dd3fc" },
    ])
}

pub fn default_card_placeholders() -> Value {
    json!({
        "S01": {
            "slotId": "S01",
            "role": "opening_title",
            "label": "오프닝 타이틀",
            "title": "신랑 · 신부",
            "subtitle": "우리, 결혼합니다",
            "placeholder": true,
            "typography": {
                "font": "Editorial Serif", "sizePx": 96, "weight": 600,
                "align": "center", "tracking": 0.08, "color": "#f7f1e8"
            }
        },
        "S26": {
            "slotId": "S26",
            "role": "ending_thanks",
            "label": "엔딩 감사",
            "title": "감사합니다",
            "subtitle": "함께해 주셔서 감사합니다",
            "placeholder": true,
            "typography": {
                "font": "Editorial Serif", "sizePx": 84, "weight": 500,
                "align": "center", "tracking": 0.08, "color": "#f7f1e8"
            }
        }
    })
}

fn act_for_slot(n: usize) -> (&'static str, &'static str) {
    if n <= 4 {
        ("opening", "오프닝")
    } else if n <= 14 {
        ("narrative", "서사")
    } else if n <= 22 {
        ("climax", "클라이맥스")
    } else {
        ("ending", "엔딩")
    }
}

pub fn build_skeleton() -> Value {
    let cards = default_card_placeholders();
    let mut slots = Vec::new();
    let mut cursor = LEADER_FRAMES;
    let mut acts = vec![
        json!({ "id": "opening", "label": "오프닝", "slotCount": 4, "firstSlot": 1, "slotIds": [], "startFrame": 0, "endFrame": 0 }),
        json!({ "id": "narrative", "label": "서사", "slotCount": 10, "firstSlot": 5, "slotIds": [], "startFrame": 0, "endFrame": 0 }),
        json!({ "id": "climax", "label": "클라이맥스", "slotCount": 8, "firstSlot": 15, "slotIds": [], "startFrame": 0, "endFrame": 0 }),
        json!({ "id": "ending", "label": "엔딩", "slotCount": 4, "firstSlot": 23, "slotIds": [], "startFrame": 0, "endFrame": 0 }),
    ];
    for (i, dur) in SLOT_DURATIONS.iter().enumerate() {
        let n = i + 1;
        let slot_id = format!("S{}", pad2(n));
        let (act, act_label) = act_for_slot(n);
        let is_card = CARD_SLOTS.contains(&slot_id.as_str());
        let kind = if is_card {
            "card"
        } else if VIDEO_SLOTS.contains(&(n as i64)) {
            "video"
        } else {
            "photo"
        };
        let start = cursor;
        let end = cursor + *dur;
        cursor = end;
        let structural = STRUCTURAL_SLOTS.contains(&slot_id.as_str());
        let role = if is_card {
            if slot_id == "S01" { "opening_title" } else { "ending_thanks" }
        } else {
            "media"
        };
        let card = if is_card {
            cards.get(&slot_id).cloned().unwrap_or(Value::Null)
        } else {
            Value::Null
        };
        slots.push(json!({
            "slotId": slot_id,
            "index": i,
            "act": act,
            "actLabel": act_label,
            "kind": kind,
            "role": role,
            "structuralTransition": structural,
            "startFrame": start,
            "endFrame": end,
            "localStartFrame": start - LEADER_FRAMES,
            "localEndFrame": end - LEADER_FRAMES,
            "durationFrames": dur,
            "durationSeconds": round3(*dur as f64 / OUTPUT_FPS as f64),
            "assigned": null,
            "fallbackStill": null,
            "card": card,
            "snap": null,
        }));
        if let Some(act_idx) = acts.iter().position(|a| a.get("id").and_then(|v| v.as_str()) == Some(act)) {
            if let Some(ids) = acts[act_idx].get_mut("slotIds").and_then(|v| v.as_array_mut()) {
                ids.push(json!(slot_id));
            }
            if acts[act_idx].get("startFrame").and_then(|v| v.as_i64()) == Some(0) {
                acts[act_idx]["startFrame"] = json!(start);
            }
            acts[act_idx]["endFrame"] = json!(end);
        }
    }
    json!({
        "moodId": "M1",
        "output": output_spec(),
        "avgCutSeconds": 5.2,
        "slotCount": 26,
        "mediaSlotCount": 24,
        "cardSlotCount": 2,
        "acts": acts,
        "structuralTransitionSlots": STRUCTURAL_SLOTS,
        "slots": slots,
    })
}

fn output_spec() -> Value {
    json!({
        "width": OUTPUT_WIDTH,
        "height": OUTPUT_HEIGHT,
        "fps": OUTPUT_FPS,
        "mainSeconds": MAIN_SECONDS,
        "blackLeaderSecondsBefore": LEADER_SECONDS,
        "blackLeaderSecondsAfter": LEADER_SECONDS,
        "totalSeconds": TOTAL_SECONDS,
        "mainFrames": MAIN_FRAMES,
        "leaderBeforeFrames": LEADER_FRAMES,
        "leaderAfterFrames": LEADER_FRAMES,
        "totalFrames": TOTAL_FRAMES,
    })
}

fn fine_tune_defaults(mood: &Value) -> Value {
    mood.get("fineTuneDefaults").cloned().unwrap_or_else(|| json!({}))
}

pub fn initial_state(mood_id: &str) -> WeddingState {
    let id = if get_mood(mood_id).is_some() { mood_id } else { "M1" };
    let mood = get_mood(id).unwrap();
    let skeleton = build_skeleton();
    let slots = skeleton.get("slots").cloned().unwrap_or_else(|| json!([]));
    WeddingState(json!({
        "version": WEDDING_VERSION,
        "kind": WEDDING_KIND,
        "projectId": null,
        "moodId": id,
        "mood": mood_brief(&mood),
        "specLock": mood_spec_lock(id),
        "fineTune": fine_tune_defaults(&mood),
        "output": output_spec(),
        "skeleton": skeleton,
        "slots": slots,
        "manifest": null,
        "audio": null,
        "fallbackPool": [],
        "cards": default_card_placeholders(),
        "beatMarkers": [],
        "markerLegend": marker_legend(),
        "lastSnap": null,
    }))
}

impl Default for WeddingState {
    fn default() -> Self {
        initial_state("M1")
    }
}

impl WeddingState {
    pub fn load_from_store_dir(store_dir: Option<&Path>) -> Self {
        let Some(dir) = store_dir else {
            return Self::default();
        };
        let path = dir.join(WEDDING_SIDECAR_FILENAME);
        if !path.exists() {
            return Self::default();
        }
        match fs::read(&path)
            .map_err(|e| e.to_string())
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).map_err(|e| e.to_string()))
        {
            Ok(v) if v.get("kind").and_then(|k| k.as_str()) == Some(WEDDING_KIND) => WeddingState(v),
            Ok(_) => Self::default(),
            Err(e) => {
                eprintln!(
                    "[wedding_host] failed to read {}: {e}; starting empty wedding state",
                    path.display()
                );
                Self::default()
            }
        }
    }

    pub fn save_atomic(&self, store_dir: Option<&Path>) -> Result<(), String> {
        let Some(dir) = store_dir else {
            return Ok(());
        };
        fs::create_dir_all(dir).map_err(|e| format!("create store_dir: {e}"))?;
        let target = dir.join(WEDDING_SIDECAR_FILENAME);
        let tmp = dir.join(format!(
            ".{WEDDING_SIDECAR_FILENAME}.tmp.{}",
            std::process::id()
        ));
        let bytes = serde_json::to_vec_pretty(&self.0)
            .map_err(|e| format!("serialize wedding state: {e}"))?;
        {
            let mut f = File::create(&tmp)
                .map_err(|e| format!("create tmp wedding state {}: {e}", tmp.display()))?;
            f.write_all(&bytes)
                .map_err(|e| format!("write tmp wedding state: {e}"))?;
            f.sync_all()
                .map_err(|e| format!("sync tmp wedding state: {e}"))?;
        }
        fs::rename(&tmp, &target)
            .map_err(|e| format!("rename {} -> {}: {e}", tmp.display(), target.display()))?;
        Ok(())
    }
}

fn opt_str(v: &Value, camel: &str, snake: &str) -> Option<String> {
    v.get(camel)
        .or_else(|| v.get(snake))
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
}

fn default_fallback_pool() -> Value {
    let mut pool = Vec::new();
    for i in 0..6 {
        let n = i + 1;
        let id = format!("FB{}", pad2(n));
        let file = format!("stills/fallback_{}.jpg", pad2(n));
        pool.push(json!({
            "id": id,
            "file": file,
            "thumbnail": make_slot_thumb(&id, "photo", 40 + i as i64),
            "label": format!("예비 스틸 {n}"),
        }));
    }
    Value::Array(pool)
}

pub fn synthetic_manifest() -> Value {
    let skeleton = build_skeleton();
    let mut media = Vec::new();
    let mut media_idx = 0usize;
    for slot in skeleton.get("slots").and_then(|v| v.as_array()).cloned().unwrap_or_default() {
        let kind = slot.get("kind").and_then(|v| v.as_str()).unwrap_or("photo");
        if kind == "card" {
            continue;
        }
        media_idx += 1;
        let slot_id = slot.get("slotId").and_then(|v| v.as_str()).unwrap_or("");
        let ext = if kind == "video" { "mp4" } else { "jpg" };
        media.push(json!({
            "assetId": format!("wed_{}_{}", kind, pad2(media_idx)),
            "slotId": slot_id,
            "kind": kind,
            "file": format!("media/wedding_{}_{}.{}", kind, pad2(media_idx), ext),
            "durationFrames": slot.get("durationFrames"),
            "thumbnail": make_slot_thumb(slot_id, kind, (media_idx - 1) as i64),
        }));
    }
    json!({
        "projectId": "wedding-synthetic-w2",
        "title": "우리, 결혼합니다",
        "couple": { "groom": "신랑", "bride": "신부" },
        "media": media,
        "fallbackPool": default_fallback_pool(),
        "cards": default_card_placeholders(),
        "audio": {
            "assetId": "wed_audio_master",
            "file": "audio/wedding_master.wav",
            "bpm": 96,
            "offsetFrames": LEADER_FRAMES,
        }
    })
}

fn normalize_manifest(raw: Option<&Value>) -> Result<Value, WeddingError> {
    let synthetic = synthetic_manifest();
    let src = match raw {
        Some(v) if v.is_object() => v,
        _ => &synthetic,
    };
    let media_src = src
        .get("media")
        .and_then(|v| v.as_array())
        .ok_or_else(|| err("WEDDING_MANIFEST_INVALID", "manifest.media array required", "$.manifest.media"))?;
    let mut media = Vec::new();
    for (i, item) in media_src.iter().enumerate() {
        let file = item
            .get("file")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                err(
                    "WEDDING_MANIFEST_INVALID",
                    "media.file required",
                    format!("$.manifest.media[{i}].file"),
                )
            })?;
        let kind = match item.get("kind").and_then(|v| v.as_str()) {
            Some("video") => "video",
            Some("photo") => "photo",
            other => {
                return Err(err(
                    "WEDDING_MANIFEST_INVALID",
                    format!("media.kind must be photo|video: {}", other.unwrap_or("null")),
                    format!("$.manifest.media[{i}].kind"),
                ));
            }
        };
        let slot_id = item
            .get("slotId")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let asset_id = item
            .get("assetId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("wed_{}_{}", kind, pad2(i + 1)));
        let thumbnail = item
            .get("thumbnail")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| make_slot_thumb(&format!("M{}", pad2(i + 1)), kind, i as i64));
        let duration = item.get("durationFrames").and_then(|v| v.as_i64()).filter(|v| *v > 0);
        media.push(json!({
            "assetId": asset_id,
            "slotId": slot_id,
            "kind": kind,
            "file": file,
            "durationFrames": duration,
            "thumbnail": thumbnail,
        }));
    }
    let pool = match src.get("fallbackPool").and_then(|v| v.as_array()) {
        Some(arr) if arr.len() >= 5 && arr.len() <= 6 => {
            let mut out = Vec::new();
            for (i, item) in arr.iter().enumerate() {
                let n = i + 1;
                let id = item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| format!("FB{}", pad2(n)));
                let file = item
                    .get("file")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| format!("stills/fallback_{}.jpg", pad2(n)));
                let thumbnail = item
                    .get("thumbnail")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| make_slot_thumb(&id, "photo", 40 + i as i64));
                let label = item
                    .get("label")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| format!("예비 스틸 {n}"));
                out.push(json!({ "id": id, "file": file, "thumbnail": thumbnail, "label": label }));
            }
            Value::Array(out)
        }
        _ => default_fallback_pool(),
    };
    let mut cards = default_card_placeholders();
    if let Some(src_cards) = src.get("cards").and_then(|v| v.as_object()) {
        if let Some(c) = cards.as_object_mut() {
            for (k, v) in src_cards {
                c.insert(k.clone(), v.clone());
            }
        }
    }
    let audio_src = src.get("audio").cloned().unwrap_or_else(|| json!({}));
    let audio = json!({
        "assetId": audio_src.get("assetId").cloned().unwrap_or(Value::Null),
        "file": audio_src.get("file").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()).unwrap_or("audio/wedding_master.wav"),
        "bpm": audio_src.get("bpm").and_then(|v| v.as_f64()).filter(|v| *v > 0.0).unwrap_or(96.0),
        "offsetFrames": audio_src.get("offsetFrames").and_then(|v| v.as_i64()).filter(|v| *v >= 0).unwrap_or(LEADER_FRAMES),
    });
    let project_id = src
        .get("projectId")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "wedding-project".into());
    Ok(json!({
        "projectId": project_id,
        "title": src.get("title").and_then(|v| v.as_str()).unwrap_or("우리, 결혼합니다"),
        "couple": src.get("couple").cloned().unwrap_or_else(|| json!({ "groom": "신랑", "bride": "신부" })),
        "media": media,
        "fallbackPool": pool,
        "cards": cards,
        "audio": audio,
    }))
}

fn select_mood_state(state: &Value, mood_id: &str) -> Result<Value, WeddingError> {
    let mood = get_mood(mood_id)
        .ok_or_else(|| err("WEDDING_MOOD_INVALID", format!("unknown mood: {mood_id}"), "$.moodId"))?;
    let mut out = state.clone();
    out["moodId"] = json!(mood_id);
    out["mood"] = mood_brief(&mood);
    out["specLock"] = mood_spec_lock(mood_id);
    out["fineTune"] = fine_tune_defaults(&mood);
    Ok(out)
}

fn adjust_fine_tune_state(state: &Value, action: &Value) -> Result<Value, WeddingError> {
    let patch = action
        .get("patch")
        .or_else(|| action.get("fineTune"))
        .cloned()
        .unwrap_or_else(|| {
            let mut obj = serde_json::Map::new();
            if let Some(map) = action.as_object() {
                for (k, v) in map {
                    if k != "action" {
                        obj.insert(k.clone(), v.clone());
                    }
                }
            }
            Value::Object(obj)
        });
    let map = patch
        .as_object()
        .filter(|m| !m.is_empty())
        .ok_or_else(|| err("WEDDING_FINE_TUNE_INVALID", "fine-tune patch object required", "$.patch"))?;
    let mood_id = state.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1");
    let mood = get_mood(mood_id).unwrap_or_else(|| get_mood("M1").unwrap());
    let locked_spec = mood.get("spec").and_then(|v| v.as_object()).cloned().unwrap_or_default();
    let ranges = fine_tune_ranges();
    let mut out = state.clone();
    let fine = out
        .get_mut("fineTune")
        .and_then(|v| v.as_object_mut())
        .ok_or_else(|| err("WEDDING_FINE_TUNE_INVALID", "state.fineTune missing", "$.fineTune"))?;
    for (key, value) in map {
        if ranges.get(key).is_none() {
            if locked_spec.contains_key(key) {
                return Err(err(
                    "WEDDING_SPEC_LOCKED",
                    format!("spec field locked (80%): {key}"),
                    format!("$.patch.{key}"),
                ));
            }
            return Err(err(
                "WEDDING_FINE_TUNE_INVALID",
                format!("unknown fine-tune key: {key}"),
                format!("$.patch.{key}"),
            ));
        }
        let num = value
            .as_f64()
            .filter(|v| v.is_finite() && *v >= 0.0 && *v <= 1.0)
            .ok_or_else(|| {
                err(
                    "WEDDING_FINE_TUNE_INVALID",
                    format!("{key} must be within [0, 1]"),
                    format!("$.patch.{key}"),
                )
            })?;
        fine.insert(key.clone(), json!(num));
    }
    Ok(out)
}

fn place_manifest_slots(state: &Value, manifest: &Value) -> Result<Value, WeddingError> {
    let skeleton = build_skeleton();
    let mut slots = skeleton
        .get("slots")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut seen: Vec<String> = Vec::new();
    let media_items = manifest.get("media").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    for item in &media_items {
        let slot_id = item.get("slotId").and_then(|v| v.as_str()).map(|s| s.to_string());
        let target_idx = if let Some(id) = slot_id {
            let idx = slots
                .iter()
                .position(|s| s.get("slotId").and_then(|v| v.as_str()) == Some(id.as_str()))
                .ok_or_else(|| err("WEDDING_SLOT_INVALID", format!("unknown slotId: {id}"), "$.manifest.media"))?;
            if slots[idx].get("kind").and_then(|v| v.as_str()) == Some("card") {
                return Err(err(
                    "WEDDING_SLOT_TYPE_INVALID",
                    format!("card slot cannot take media: {id}"),
                    "$.manifest.media",
                ));
            }
            if seen.contains(&id) {
                return Err(err(
                    "WEDDING_SLOT_INVALID",
                    format!("duplicate slot assignment: {id}"),
                    "$.manifest.media",
                ));
            }
            idx
        } else {
            slots
                .iter()
                .position(|s| {
                    let id = s.get("slotId").and_then(|v| v.as_str()).unwrap_or("");
                    s.get("kind").and_then(|v| v.as_str()) != Some("card") && !seen.contains(&id.to_string())
                })
                .ok_or_else(|| err("WEDDING_SLOT_INVALID", "no empty media slot left", "$.manifest.media"))?
        };
        let id = slots[target_idx]
            .get("slotId")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        seen.push(id);
        let duration = item
            .get("durationFrames")
            .and_then(|v| v.as_i64())
            .or_else(|| slots[target_idx].get("durationFrames").and_then(|v| v.as_i64()));
        slots[target_idx]["assigned"] = json!({
            "assetId": item.get("assetId"),
            "kind": item.get("kind"),
            "file": item.get("file"),
            "durationFrames": duration,
            "thumbnail": item.get("thumbnail"),
        });
    }
    let pool = manifest
        .get("fallbackPool")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let cards = manifest.get("cards").cloned().unwrap_or_else(default_card_placeholders);
    let mut pool_cursor = 0usize;
    for slot in &mut slots {
        let is_card = slot.get("kind").and_then(|v| v.as_str()) == Some("card");
        if is_card {
            let id = slot.get("slotId").and_then(|v| v.as_str()).unwrap_or("").to_string();
            if let Some(card) = cards.get(&id) {
                slot["card"] = card.clone();
            }
        }
        if !pool.is_empty() {
            let still = pool[pool_cursor % pool.len()].get("file").cloned().unwrap_or(Value::Null);
            slot["fallbackStill"] = still;
            pool_cursor += 1;
        }
    }
    let mut out = state.clone();
    out["skeleton"] = skeleton;
    out["slots"] = json!(slots);
    out["manifest"] = manifest.clone();
    out["projectId"] = manifest.get("projectId").cloned().unwrap_or(Value::Null);
    out["fallbackPool"] = json!(pool);
    out["cards"] = cards;
    out["audio"] = manifest.get("audio").cloned().unwrap_or(Value::Null);
    Ok(out)
}

fn create_project_state(
    state: &Value,
    manifest_raw: Option<&Value>,
    mood_id: Option<&str>,
) -> Result<Value, WeddingError> {
    let mut out = state.clone();
    if let Some(id) = mood_id {
        out = select_mood_state(&out, id)?;
    }
    let manifest = normalize_manifest(manifest_raw)?;
    out = place_manifest_slots(&out, &manifest)?;
    out["beatMarkers"] = json!([]);
    out["lastSnap"] = Value::Null;
    Ok(out)
}

pub fn analyze_beats_state(state: &Value, action: &Value) -> Result<Value, WeddingError> {
    let manifest_audio = state.get("audio").cloned().unwrap_or_else(|| json!({}));
    let bpm = action
        .get("bpm")
        .and_then(|v| v.as_f64())
        .filter(|v| *v > 0.0)
        .or_else(|| manifest_audio.get("bpm").and_then(|v| v.as_f64()).filter(|v| *v > 0.0))
        .unwrap_or(96.0);
    let offset = action
        .get("offsetFrames")
        .and_then(|v| v.as_i64())
        .filter(|v| *v >= 0)
        .or_else(|| manifest_audio.get("offsetFrames").and_then(|v| v.as_i64()).filter(|v| *v >= 0))
        .unwrap_or(LEADER_FRAMES);
    let beat_step = (((60.0 / bpm) * OUTPUT_FPS as f64).round() as i64).max(1);

    let mut beat_frames: Vec<i64> = Vec::new();
    if let Some(raw_beats) = action.get("beats") {
        let arr = raw_beats
            .as_array()
            .ok_or_else(|| err("WEDDING_BEAT_OPTIONS_INVALID", "beats must be an array of frame numbers", "$.beats"))?;
        for v in arr {
            if let Some(f) = v.as_f64().filter(|f| f.is_finite()) {
                let frame = f.round() as i64;
                if (0..=TOTAL_FRAMES).contains(&frame) {
                    beat_frames.push(frame);
                }
            }
        }
    } else {
        let mut f = offset;
        while f <= TOTAL_FRAMES {
            beat_frames.push(f);
            f += beat_step;
        }
    }

    let mut markers: Vec<Value> = Vec::new();
    for (i, frame) in beat_frames.iter().enumerate() {
        if i % 4 == 0 {
            let idx = i / 4;
            markers.push(json!({
                "id": format!("bd-{idx}"),
                "type": "downbeat",
                "color": "#f2a33c",
                "frame": frame,
                "seconds": round3(*frame as f64 / OUTPUT_FPS as f64),
                "beatIndex": idx,
                "label": format!("다운비트 {}", idx + 1),
            }));
        }
    }
    let skeleton = build_skeleton();
    let skeleton_slots = skeleton.get("slots").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    for slot_id in STRUCTURAL_SLOTS {
        if let Some(slot) = skeleton_slots
            .iter()
            .find(|s| s.get("slotId").and_then(|v| v.as_str()) == Some(slot_id))
        {
            let frame = slot.get("startFrame").and_then(|v| v.as_i64()).unwrap_or(0);
            markers.push(json!({
                "id": format!("st-{slot_id}"),
                "type": "structural",
                "color": "#a78bfa",
                "frame": frame,
                "seconds": round3(frame as f64 / OUTPUT_FPS as f64),
                "slotId": slot_id,
                "label": format!("구조 전환 {slot_id}"),
            }));
        }
    }
    for slot in &skeleton_slots {
        if slot.get("kind").and_then(|v| v.as_str()) == Some("card") {
            continue;
        }
        let slot_id = slot.get("slotId").and_then(|v| v.as_str()).unwrap_or("");
        let start = slot.get("startFrame").and_then(|v| v.as_i64()).unwrap_or(0);
        let end = slot.get("endFrame").and_then(|v| v.as_i64()).unwrap_or(0);
        let dur = slot.get("durationFrames").and_then(|v| v.as_i64()).unwrap_or(0);
        let pad = ((dur as f64) * 0.12).floor() as i64;
        let pad = pad.clamp(2, 12);
        let in_frame = start + pad;
        let out_frame = end - pad;
        markers.push(json!({
            "id": format!("sub-{slot_id}-in"),
            "type": "subtitle",
            "color": "#7dd3fc",
            "edge": "in",
            "frame": in_frame,
            "seconds": round3(in_frame as f64 / OUTPUT_FPS as f64),
            "slotId": slot_id,
            "label": format!("자막 IN {slot_id}"),
        }));
        markers.push(json!({
            "id": format!("sub-{slot_id}-out"),
            "type": "subtitle",
            "color": "#7dd3fc",
            "edge": "out",
            "frame": out_frame,
            "seconds": round3(out_frame as f64 / OUTPUT_FPS as f64),
            "slotId": slot_id,
            "label": format!("자막 OUT {slot_id}"),
        }));
    }
    markers.sort_by(|a, b| {
        let fa = a.get("frame").and_then(|v| v.as_i64()).unwrap_or(0);
        let fb = b.get("frame").and_then(|v| v.as_i64()).unwrap_or(0);
        fa.cmp(&fb)
            .then_with(|| marker_order(a).cmp(&marker_order(b)))
            .then_with(|| {
                let ia = a.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let ib = b.get("id").and_then(|v| v.as_str()).unwrap_or("");
                ia.cmp(ib)
            })
    });

    let mut out = state.clone();
    out["audio"] = json!({
        "assetId": action.get("audioAssetId").and_then(|v| v.as_str()).map(|s| s.to_string())
            .or_else(|| manifest_audio.get("assetId").and_then(|v| v.as_str()).map(|s| s.to_string())),
        "file": action.get("audioFile").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty())
            .or_else(|| manifest_audio.get("file").and_then(|v| v.as_str()))
            .unwrap_or("audio/wedding_master.wav"),
        "bpm": bpm,
        "offsetFrames": offset,
        "beatStepFrames": beat_step,
    });
    out["beatMarkers"] = json!(markers);
    out["markerLegend"] = marker_legend();
    Ok(out)
}

fn marker_order(m: &Value) -> i32 {
    match m.get("type").and_then(|v| v.as_str()) {
        Some("downbeat") => 0,
        Some("structural") => 1,
        Some("subtitle") => 2,
        _ => 3,
    }
}

fn snap_cut_state(state: &Value, action: &Value) -> Result<Value, WeddingError> {
    let slot_id = opt_str(action, "slotId", "slot_id")
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| err("WEDDING_SLOT_INVALID", "slotId required", "$.slotId"))?;
    let target_raw = action
        .get("targetFrame")
        .or_else(|| action.get("target_frame"))
        .and_then(|v| v.as_f64())
        .filter(|v| v.is_finite())
        .ok_or_else(|| err("WEDDING_SNAP_TARGET_INVALID", "targetFrame must be finite", "$.targetFrame"))?;
    let tolerance = action
        .get("tolerance")
        .and_then(|v| v.as_i64())
        .filter(|v| *v >= 0)
        .unwrap_or(SNAP_TOLERANCE_FRAMES);
    let target = target_raw.round() as i64;

    let mut out = state.clone();
    let slots = out
        .get_mut("slots")
        .and_then(|v| v.as_array_mut())
        .ok_or_else(|| err("WEDDING_SLOT_INVALID", "state.slots missing", "$.slots"))?;
    let slot_idx = slots
        .iter()
        .position(|s| s.get("slotId").and_then(|v| v.as_str()) == Some(slot_id.as_str()))
        .ok_or_else(|| err("WEDDING_SLOT_INVALID", format!("unknown slotId: {slot_id}"), "$.slotId"))?;

    let downbeats: Vec<i64> = state
        .get("beatMarkers")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|m| m.get("type").and_then(|v| v.as_str()) == Some("downbeat"))
                .filter_map(|m| m.get("frame").and_then(|v| v.as_i64()))
                .collect()
        })
        .unwrap_or_default();

    let result = if downbeats.is_empty() {
        json!({
            "slotId": slot_id,
            "targetFrame": target,
            "nearestBeatFrame": null,
            "snappedFrame": target,
            "deltaFrames": 0,
            "errorFrames": null,
            "tolerance": tolerance,
            "snapped": false,
            "overTolerance": false,
            "display": "비트 마커 없음",
        })
    } else {
        let mut nearest = downbeats[0];
        for f in &downbeats {
            let d = (target - *f).abs();
            let nd = (target - nearest).abs();
            if d < nd || (d == nd && *f < nearest) {
                nearest = *f;
            }
        }
        let delta = target - nearest;
        let abs = delta.abs();
        let snapped = abs <= tolerance;
        let display = if snapped {
            format!("스냅 {nearest}f (Δ{}{}f)", if delta >= 0 { "+" } else { "" }, delta)
        } else {
            format!("오차 {abs}f (±{tolerance}f 초과)")
        };
        json!({
            "slotId": slot_id,
            "targetFrame": target,
            "nearestBeatFrame": nearest,
            "snappedFrame": if snapped { nearest } else { target },
            "deltaFrames": delta,
            "errorFrames": abs,
            "tolerance": tolerance,
            "snapped": snapped,
            "overTolerance": !snapped,
            "display": display,
        })
    };
    slots[slot_idx]["snap"] = result.clone();
    out["lastSnap"] = result;
    Ok(out)
}

pub fn build_workflow_cuts(state: &Value) -> Vec<Value> {
    let slots = state.get("slots").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let downbeats: Vec<i64> = state
        .get("beatMarkers")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter(|m| m.get("type").and_then(|v| v.as_str()) == Some("downbeat"))
                .filter_map(|m| m.get("frame").and_then(|v| v.as_i64()))
                .collect()
        })
        .unwrap_or_default();
    let mut out = Vec::new();
    for (i, slot) in slots.iter().enumerate() {
        let slot_id = slot.get("slotId").and_then(|v| v.as_str()).unwrap_or("");
        let start = slot.get("startFrame").and_then(|v| v.as_i64()).unwrap_or(0);
        let mut beat_index = i as i64;
        if !downbeats.is_empty() {
            let mut best = 0usize;
            let mut best_d = i64::MAX;
            for (bi, f) in downbeats.iter().enumerate() {
                let d = (start - *f).abs();
                if d < best_d {
                    best_d = d;
                    best = bi;
                }
            }
            beat_index = best as i64;
        }
        let kind = slot.get("kind").and_then(|v| v.as_str()).unwrap_or("photo");
        let act_label = slot.get("actLabel").and_then(|v| v.as_str()).unwrap_or("");
        let title = if kind == "card" {
            let label = slot.pointer("/card/label").and_then(|v| v.as_str()).unwrap_or("카드");
            let t = slot.pointer("/card/title").and_then(|v| v.as_str()).unwrap_or(slot_id);
            format!("{label} · {t}")
        } else {
            format!("{act_label} {slot_id}")
        };
        let file = slot.pointer("/assigned/file").cloned().unwrap_or(Value::Null);
        let thumb = slot.pointer("/assigned/thumbnail").cloned().unwrap_or(Value::Null);
        out.push(json!({
            "slotId": slot_id,
            "title": title,
            "beatIndex": beat_index,
            "durationFrames": slot.get("durationFrames"),
            "file": file,
            "thumbnail": thumb,
            "fallbackStill": slot.get("fallbackStill"),
            "kind": kind,
            "act": slot.get("act"),
        }));
    }
    out
}

pub fn wedding_summary(state: &Value) -> Value {
    let slots = state.get("slots").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let media_count = slots.iter().filter(|s| s.get("kind").and_then(|v| v.as_str()) != Some("card")).count();
    let card_count = slots.len() - media_count;
    let assigned = slots
        .iter()
        .filter(|s| s.get("kind").and_then(|v| v.as_str()) != Some("card"))
        .filter(|s| s.get("assigned").map(|v| !v.is_null()).unwrap_or(false))
        .count();
    let mut downbeat = 0usize;
    let mut structural = 0usize;
    let mut subtitle = 0usize;
    let markers = state.get("beatMarkers").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    for m in &markers {
        match m.get("type").and_then(|v| v.as_str()) {
            Some("downbeat") => downbeat += 1,
            Some("structural") => structural += 1,
            Some("subtitle") => subtitle += 1,
            _ => {}
        }
    }
    json!({
        "moodId": state.get("moodId"),
        "projectId": state.get("projectId"),
        "totalSeconds": TOTAL_SECONDS,
        "mainSeconds": MAIN_SECONDS,
        "fps": OUTPUT_FPS,
        "resolution": format!("{OUTPUT_WIDTH}x{OUTPUT_HEIGHT}"),
        "slotCount": slots.len(),
        "mediaSlotCount": media_count,
        "cardSlotCount": card_count,
        "assignedMedia": assigned,
        "unassignedMedia": media_count - assigned,
        "fallbackPoolSize": state.get("fallbackPool").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0),
        "cardPlaceholders": slots.iter().filter(|s| s.pointer("/card/placeholder").and_then(|v| v.as_bool()) == Some(true)).count(),
        "structuralTransitions": STRUCTURAL_SLOTS,
        "markers": { "downbeat": downbeat, "structural": structural, "subtitle": subtitle },
        "markerTotal": markers.len(),
        "specLock": state.get("specLock"),
        "fineTune": state.get("fineTune"),
        "lastSnap": state.get("lastSnap"),
    })
}

pub fn apply_action(state: &WeddingState, action: &Value) -> Result<WeddingOutcome, WeddingError> {
    let name = action
        .get("action")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| err("WEDDING_ACTION_INVALID", "action required", "$.action"))?;
    let state = &state.0;
    match name.as_str() {
        "select_mood" | "set_mood" => {
            let mood_id = opt_str(action, "moodId", "mood_id")
                .ok_or_else(|| err("WEDDING_MOOD_INVALID", "moodId required", "$.moodId"))?;
            let next = select_mood_state(state, &mood_id)?;
            Ok(WeddingOutcome { state: WeddingState(next), workflow_cuts: None, reset_workflow: false })
        }
        "fine_tune" | "adjust_fine_tune" => {
            let next = adjust_fine_tune_state(state, action)?;
            Ok(WeddingOutcome { state: WeddingState(next), workflow_cuts: None, reset_workflow: false })
        }
        "create_project" | "create" => {
            let mood_id = opt_str(action, "moodId", "mood_id");
            let next = create_project_state(state, action.get("manifest"), mood_id.as_deref())?;
            let cuts = build_workflow_cuts(&next);
            Ok(WeddingOutcome {
                state: WeddingState(next),
                workflow_cuts: Some(cuts),
                reset_workflow: true,
            })
        }
        "place_slots" | "place_manifest" => {
            let manifest = action
                .get("manifest")
                .cloned()
                .or_else(|| state.get("manifest").cloned())
                .unwrap_or_else(synthetic_manifest);
            let normalized = normalize_manifest(Some(&manifest))?;
            let next = place_manifest_slots(state, &normalized)?;
            let cuts = build_workflow_cuts(&next);
            Ok(WeddingOutcome {
                state: WeddingState(next),
                workflow_cuts: Some(cuts),
                reset_workflow: false,
            })
        }
        "analyze_beats" | "set_beat_markers" => {
            let next = analyze_beats_state(state, action)?;
            Ok(WeddingOutcome { state: WeddingState(next), workflow_cuts: None, reset_workflow: false })
        }
        "snap_cut" | "snap_cut_point" => {
            let next = snap_cut_state(state, action)?;
            Ok(WeddingOutcome { state: WeddingState(next), workflow_cuts: None, reset_workflow: false })
        }
        "reset" => {
            let mood_id = opt_str(action, "moodId", "mood_id").unwrap_or_else(|| "M1".into());
            Ok(WeddingOutcome {
                state: initial_state(&mood_id),
                workflow_cuts: None,
                reset_workflow: false,
            })
        }
        other => Err(err(
            "WEDDING_ACTION_INVALID",
            format!("unknown action: {other}"),
            "$.action",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn created() -> WeddingState {
        let mut s = WeddingState::default();
        let out = apply_action(&s, &json!({ "action": "create_project" })).unwrap();
        s = out.state;
        let out = apply_action(&s, &json!({ "action": "analyze_beats" })).unwrap();
        out.state
    }

    #[test]
    fn mood_lookbook_and_spec_lock() {
        let moods = moods();
        assert_eq!(moods.len(), 4);
        let avg: Vec<f64> = moods
            .iter()
            .map(|m| m.get("avgCutSeconds").and_then(|v| v.as_f64()).unwrap())
            .collect();
        assert_eq!(avg, vec![5.2, 4.8, 4.3, 4.0]);
        let state = WeddingState::default();
        assert_eq!(state.0.pointer("/specLock/lockedRatio").and_then(|v| v.as_f64()), Some(0.8));
        assert_eq!(state.0.pointer("/specLock/adjustableRatio").and_then(|v| v.as_f64()), Some(0.2));
        let out = apply_action(&state, &json!({ "action": "select_mood", "moodId": "M2" })).unwrap();
        assert_eq!(out.state.0.get("moodId").and_then(|v| v.as_str()), Some("M2"));
        let tuned = apply_action(&out.state, &json!({ "action": "fine_tune", "patch": { "warmth": 0.7 } })).unwrap();
        assert_eq!(tuned.state.0.pointer("/fineTune/warmth").and_then(|v| v.as_f64()), Some(0.7));
        let locked = apply_action(&tuned.state, &json!({ "action": "fine_tune", "patch": { "fps": 30 } }));
        assert!(locked.is_err());
        assert_eq!(locked.err().unwrap().code, "WEDDING_SPEC_LOCKED");
    }

    #[test]
    fn skeleton_is_141s_26_slots_and_three_marker_colors() {
        let sk = build_skeleton();
        let slots = sk.get("slots").and_then(|v| v.as_array()).unwrap();
        assert_eq!(slots.len(), 26);
        let total: i64 = slots
            .iter()
            .map(|s| s.get("durationFrames").and_then(|v| v.as_i64()).unwrap())
            .sum();
        assert_eq!(total, 3240);
        assert_eq!(slots[0].get("startFrame").and_then(|v| v.as_i64()), Some(72));
        assert_eq!(slots[25].get("endFrame").and_then(|v| v.as_i64()), Some(3312));
        let structural: Vec<&str> = slots
            .iter()
            .filter(|s| s.get("structuralTransition").and_then(|v| v.as_bool()) == Some(true))
            .filter_map(|s| s.get("slotId").and_then(|v| v.as_str()))
            .collect();
        assert_eq!(structural, vec!["S05", "S11", "S15", "S20", "S24"]);

        let state = created();
        let markers = state.0.get("beatMarkers").and_then(|v| v.as_array()).unwrap();
        let count = |t: &str| {
            markers
                .iter()
                .filter(|m| m.get("type").and_then(|v| v.as_str()) == Some(t))
                .count()
        };
        assert!(count("downbeat") > 0);
        assert_eq!(count("structural"), 5);
        assert_eq!(count("subtitle"), 48);
        let colors: std::collections::HashSet<String> = markers
            .iter()
            .filter_map(|m| m.get("color").and_then(|v| v.as_str()).map(|s| s.to_string()))
            .collect();
        assert_eq!(colors.len(), 3);
    }

    #[test]
    fn manifest_places_24_media_and_six_fallback_stills() {
        let state = created();
        let slots = state.0.get("slots").and_then(|v| v.as_array()).unwrap();
        assert_eq!(slots.iter().filter(|s| !s.get("assigned").unwrap().is_null()).count(), 24);
        assert_eq!(state.0.get("fallbackPool").and_then(|v| v.as_array()).unwrap().len(), 6);
        assert_eq!(state.0.get("projectId").and_then(|v| v.as_str()), Some("wedding-synthetic-w2"));
        let summary = wedding_summary(&state.0);
        assert_eq!(summary.get("slotCount").and_then(|v| v.as_u64()), Some(26));
        assert_eq!(summary.get("assignedMedia").and_then(|v| v.as_u64()), Some(24));
        assert_eq!(summary.get("cardPlaceholders").and_then(|v| v.as_u64()), Some(2));
        assert_eq!(state.0.pointer("/cards/S01/placeholder").and_then(|v| v.as_bool()), Some(true));
        let cuts = build_workflow_cuts(&state.0);
        assert_eq!(cuts.len(), 26);
    }

    #[test]
    fn snap_within_four_frames_and_numeric_error_beyond() {
        let state = created();
        let db = state.0.get("beatMarkers").and_then(|v| v.as_array()).unwrap()
            .iter()
            .find(|m| m.get("type").and_then(|v| v.as_str()) == Some("downbeat"))
            .and_then(|m| m.get("frame").and_then(|v| v.as_i64()))
            .unwrap();
        let ok = apply_action(&state, &json!({ "action": "snap_cut", "slotId": "S02", "targetFrame": db + 4 })).unwrap();
        assert_eq!(ok.state.0.pointer("/lastSnap/snapped").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(ok.state.0.pointer("/lastSnap/snappedFrame").and_then(|v| v.as_i64()), Some(db));
        let over = apply_action(&state, &json!({ "action": "snap_cut", "slotId": "S02", "targetFrame": db + 7 })).unwrap();
        assert_eq!(over.state.0.pointer("/lastSnap/overTolerance").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(over.state.0.pointer("/lastSnap/errorFrames").and_then(|v| v.as_i64()), Some(7));
        let display = over.state.0.pointer("/lastSnap/display").and_then(|v| v.as_str()).unwrap();
        assert!(display.contains('7'));
    }

    #[test]
    fn workflow_cuts_seed_and_sync_w1_without_resetting_slots() {
        let state = created();
        let cuts = build_workflow_cuts(&state.0);
        let wf = crate::workflow_host::workflow_from_cuts(&cuts, Some("wedding-synthetic-w2"));
        assert_eq!(wf.cuts.len(), 26);
        assert_eq!(wf.project_id.as_deref(), Some("wedding-synthetic-w2"));
        let synced = crate::workflow_host::sync_workflow_cuts(&wf, &cuts);
        assert_eq!(synced.cuts.len(), 26);
        assert_eq!(synced.cuts[0].slot_id, "S01");
        assert_eq!(synced.cuts[25].slot_id, "S26");
    }

    #[test]
    fn sidecar_roundtrip_persists_state() {
        let dir = std::env::temp_dir().join(format!(
            "montacut-wedding-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let state = created();
        state.save_atomic(Some(&dir)).unwrap();
        let loaded = WeddingState::load_from_store_dir(Some(&dir));
        assert_eq!(
            loaded.0.get("projectId").and_then(|v| v.as_str()),
            Some("wedding-synthetic-w2")
        );
        assert_eq!(
            loaded.0.get("beatMarkers").and_then(|v| v.as_array()).unwrap().len(),
            state.0.get("beatMarkers").and_then(|v| v.as_array()).unwrap().len()
        );
        assert_eq!(
            loaded.0.get("slots").and_then(|v| v.as_array()).unwrap().len(),
            26
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
