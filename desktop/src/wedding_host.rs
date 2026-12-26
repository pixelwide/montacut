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

pub const WEDDING_W3_VERSION: u32 = 1;
pub const LUT_FILE: &str = "luts/montacut_m1_editorial_classic_33.cube";
pub const LUT_CUBE_SIZE: i64 = 33;
pub const LUT_MIX_TICKS: [f64; 2] = [0.7, 1.0];
pub const LUT_MIX_TOLERANCE: f64 = 0.035;
pub const SUBTITLE_SAFE_PERCENT: i64 = 15;
pub const SUBTITLE_SAFE_WIDTH: i64 = 1344;
pub const SUBTITLE_SAFE_HEIGHT: i64 = 756;
pub const SUBTITLE_COUNT_MIN: usize = 7;
pub const SUBTITLE_COUNT_MAX: usize = 9;
pub const SUBTITLE_COUNT_WARN: usize = 10;

pub const WEDDING_W4_VERSION: u32 = 1;
pub const W4_PENDING_APPROVAL: &str = "PENDING_OWNER_VISUAL_APPROVAL";

fn font_pair(mood_id: &str) -> [&'static str; 2] {
    match mood_id {
        "M3" => ["Noto Sans KR", "Inter"],
        "M4" => ["Gowun Dodum", "Cormorant"],
        _ => ["Noto Serif KR", "Cormorant"],
    }
}

fn default_grading() -> Value {
    json!({
        "fixedOrder": ["lookLut", "skinGuard", "filmTexture"],
        "lookLut": {
            "file": LUT_FILE,
            "cubeSize": LUT_CUBE_SIZE,
            "mode": "color",
            "mix": 0.7,
            "ticks": LUT_MIX_TICKS,
            "applied": false,
        },
        "skinGuard": { "enabled": true, "level": "standard" },
        "filmTexture": {
            "grain": "off",
            "vignette": "off",
            "separateLayers": true,
            "baked": false,
        },
    })
}

fn snap_lut_mix(raw: f64) -> f64 {
    let value = raw.clamp(0.0, 1.0);
    let mut best = value;
    let mut best_dist = f64::MAX;
    for tick in LUT_MIX_TICKS {
        let d = (value - tick).abs();
        if d < best_dist {
            best_dist = d;
            best = tick;
        }
    }
    if best_dist <= LUT_MIX_TOLERANCE + 1e-9 {
        round3(best)
    } else {
        round3(value)
    }
}

fn w4_preset() -> Value {
    json!({
        "id": "montacut-wedding-m1-output",
        "locked": true,
        "container": "mp4",
        "video": {
            "codec": "h264",
            "profile": "High",
            "level": "4.2",
            "levelNumber": 42,
            "width": OUTPUT_WIDTH,
            "height": OUTPUT_HEIGHT,
            "fps": OUTPUT_FPS,
            "rateControl": "VBR",
            "passes": 2,
            "bitrateMbps": 18,
            "pixFmt": "yuv420p",
            "colorSpace": "bt709",
            "colorPrimaries": "bt709",
            "colorTransfer": "bt709",
        },
        "audio": {
            "codec": "aac",
            "sampleRate": 48000,
            "channels": 2,
            "bitrateKbps": 320,
        },
        "faststart": true,
        "blackLeader": {
            "beforeSeconds": LEADER_SECONDS,
            "afterSeconds": LEADER_SECONDS,
            "beforeFrames": LEADER_FRAMES,
            "afterFrames": LEADER_FRAMES,
            "pendingApproval": true,
            "source": W4_PENDING_APPROVAL,
        },
        "loudness": {
            "targetLufs": -14.0,
            "toleranceLufs": 1.0,
            "truePeakMaxDbtp": -1.0,
            "measure": "ebur128",
            "pendingApproval": true,
            "source": W4_PENDING_APPROVAL,
        },
        "safeZone": {
            "percent": SUBTITLE_SAFE_PERCENT,
            "width": SUBTITLE_SAFE_WIDTH,
            "height": SUBTITLE_SAFE_HEIGHT,
            "pendingApproval": true,
            "source": W4_PENDING_APPROVAL,
        },
        "subtitleCounter": {
            "targetMin": SUBTITLE_COUNT_MIN,
            "targetMax": SUBTITLE_COUNT_MAX,
            "warnAt": SUBTITLE_COUNT_WARN,
        },
    })
}

fn default_w4_state() -> Value {
    json!({
        "version": WEDDING_W4_VERSION,
        "presetLocked": true,
        "outputPreset": w4_preset(),
        "reportGeneration": 0,
        "loudness": Value::Null,
        "report": Value::Null,
        "w4Export": Value::Null,
    })
}

fn json_num(v: Option<&Value>) -> Option<f64> {
    match v {
        Some(Value::Number(n)) => n.as_f64().filter(|x| x.is_finite()),
        Some(Value::String(s)) => s.trim().parse::<f64>().ok().filter(|x| x.is_finite()),
        _ => None,
    }
}

fn normalize_loudness_report(raw: Option<&Value>) -> Value {
    let Some(obj) = raw.and_then(|v| v.as_object()) else {
        return Value::Null;
    };
    let out_obj = obj.get("output").and_then(|v| v.as_object());
    let ver_obj = obj.get("verification").and_then(|v| v.as_object());
    let integrated = json_num(obj.get("integratedLufs"))
        .or_else(|| out_obj.and_then(|o| json_num(o.get("integratedLufs"))))
        .or_else(|| ver_obj.and_then(|o| json_num(o.get("integratedLufs"))));
    let true_peak = json_num(obj.get("truePeakDbtp"))
        .or_else(|| out_obj.and_then(|o| json_num(o.get("truePeakDbtp"))))
        .or_else(|| ver_obj.and_then(|o| json_num(o.get("truePeakDbtp"))));
    let target_obj = obj.get("target").and_then(|v| v.as_object());
    let target_lufs = target_obj
        .and_then(|o| json_num(o.get("integratedLufs")))
        .or_else(|| json_num(obj.get("targetLufs")))
        .unwrap_or(-14.0);
    let tolerance = target_obj
        .and_then(|o| json_num(o.get("toleranceLufs")))
        .or_else(|| json_num(obj.get("toleranceLufs")))
        .unwrap_or(1.0);
    let tp_max = target_obj
        .and_then(|o| json_num(o.get("truePeakMaxDbtp")))
        .or_else(|| json_num(obj.get("truePeakMaxDbtp")))
        .unwrap_or(-1.0);
    let computed = match (integrated, true_peak) {
        (Some(i), Some(tp)) => {
            (i - target_lufs).abs() <= tolerance + 1e-9 && tp <= tp_max + 1e-9
        }
        _ => false,
    };
    let declared = obj.get("pass").and_then(|v| v.as_bool()).unwrap_or(computed);
    let mut out = Value::Object(obj.clone());
    out["integratedLufs"] = integrated.map(|v| json!(v)).unwrap_or(Value::Null);
    out["truePeakDbtp"] = true_peak.map(|v| json!(v)).unwrap_or(Value::Null);
    out["target"] = json!({
        "integratedLufs": target_lufs,
        "toleranceLufs": tolerance,
        "truePeakMaxDbtp": tp_max,
    });
    out["pass"] = json!(declared && computed);
    if out.get("source").and_then(|v| v.as_str()).is_none() {
        out["source"] = json!("ebur128");
    }
    out
}

fn normalize_w4_state(raw: Option<&Value>) -> Value {
    let src = raw.and_then(|v| v.as_object());
    let loudness = normalize_loudness_report(src.and_then(|o| o.get("loudness")));
    let report = src
        .and_then(|o| o.get("report"))
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(Value::Null);
    let w4_export = src
        .and_then(|o| o.get("w4Export"))
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or(Value::Null);
    json!({
        "version": WEDDING_W4_VERSION,
        "presetLocked": true,
        "outputPreset": w4_preset(),
        "reportGeneration": src.and_then(|o| o.get("reportGeneration")).and_then(Value::as_u64).unwrap_or(0),
        "loudness": loudness,
        "report": report,
        "w4Export": w4_export,
    })
}

fn normalize_grading(raw: Option<&Value>) -> Value {
    let base = default_grading();
    let src = raw.and_then(|v| v.as_object());
    let lut = src.and_then(|o| o.get("lookLut")).and_then(|v| v.as_object());
    let skin = src.and_then(|o| o.get("skinGuard")).and_then(|v| v.as_object());
    let tex = src.and_then(|o| o.get("filmTexture")).and_then(|v| v.as_object());
    let mode = lut
        .and_then(|o| o.get("mode"))
        .and_then(|v| v.as_str())
        .filter(|m| *m == "color" || *m == "bw")
        .unwrap_or("color");
    let mix = match lut.and_then(|o| o.get("mix")).and_then(|v| v.as_f64()) {
        Some(v) if v.is_finite() => snap_lut_mix(v),
        _ => if mode == "bw" { 1.0 } else { 0.7 },
    };
    let file = lut
        .and_then(|o| o.get("file"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && s.ends_with(".cube"))
        .unwrap_or(LUT_FILE);
    let enabled = skin.and_then(|o| o.get("enabled")).and_then(|v| v.as_bool()).unwrap_or(true);
    let level = skin
        .and_then(|o| o.get("level"))
        .and_then(|v| v.as_str())
        .filter(|l| *l == "standard" || *l == "strong")
        .unwrap_or("standard");
    let valid_tex = |v: Option<&str>| matches!(v, Some("off" | "subtle" | "editorial"));
    let grain = tex.and_then(|o| o.get("grain")).and_then(|v| v.as_str()).filter(|v| valid_tex(Some(v))).unwrap_or("off");
    let vignette = tex.and_then(|o| o.get("vignette")).and_then(|v| v.as_str()).filter(|v| valid_tex(Some(v))).unwrap_or("off");
    let applied = lut.and_then(|o| o.get("applied")).and_then(|v| v.as_bool()).unwrap_or(false);
    json!({
        "fixedOrder": base["fixedOrder"],
        "lookLut": {
            "file": file,
            "cubeSize": LUT_CUBE_SIZE,
            "mode": mode,
            "mix": mix,
            "ticks": LUT_MIX_TICKS,
            "applied": applied,
        },
        "skinGuard": { "enabled": enabled, "level": level },
        "filmTexture": {
            "grain": grain,
            "vignette": vignette,
            "separateLayers": true,
            "baked": false,
        },
    })
}

fn default_typography(mood_id: &str) -> Value {
    let pair = font_pair(mood_id);
    json!({
        "pinned": true,
        "pair": [pair[0], pair[1]],
        "accordionOpen": false,
        "safeZone": {
            "percent": SUBTITLE_SAFE_PERCENT,
            "width": SUBTITLE_SAFE_WIDTH,
            "height": SUBTITLE_SAFE_HEIGHT,
            "autoOnSubtitleEdit": true,
            "visible": false,
        },
        "subtitleEditing": false,
        "subtitleBar": {
            "mode": "none",
            "blackBar": false,
            "preset": null,
            "toggleAllowed": false,
            "blocked": true,
        },
        "subtitles": [],
    })
}

fn normalize_typography(raw: Option<&Value>, mood_id: &str) -> Value {
    let base = default_typography(mood_id);
    let src = raw.and_then(|v| v.as_object());
    let pair_val = src
        .and_then(|o| o.get("pair"))
        .and_then(|v| v.as_array())
        .filter(|a| a.len() == 2 && a.iter().all(|x| x.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false)))
        .map(|a| json!([a[0], a[1]]))
        .unwrap_or_else(|| base["pair"].clone());
    let accordion_open = src.and_then(|o| o.get("accordionOpen")).and_then(|v| v.as_bool()).unwrap_or(false);
    let editing = src.and_then(|o| o.get("subtitleEditing")).and_then(|v| v.as_bool()).unwrap_or(false)
        || src.and_then(|o| o.get("safeZone")).and_then(|s| s.get("visible")).and_then(|v| v.as_bool()).unwrap_or(false);
    let mut subtitles: Vec<Value> = Vec::new();
    if let Some(arr) = src.and_then(|o| o.get("subtitles")).and_then(|v| v.as_array()) {
        for (i, item) in arr.iter().enumerate() {
            let text = item
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| item.get("text").and_then(|v| v.as_str()).map(|s| s.to_string()))
                .map(|s| s.trim().chars().take(200).collect::<String>())
                .unwrap_or_default();
            if text.is_empty() {
                continue;
            }
            let id = item
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("sub-{}", i + 1));
            let slot_id = item
                .get("slotId")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            subtitles.push(json!({ "id": id, "text": text, "slotId": slot_id }));
        }
    }
    json!({
        "pinned": true,
        "pair": pair_val,
        "accordionOpen": accordion_open,
        "safeZone": {
            "percent": SUBTITLE_SAFE_PERCENT,
            "width": SUBTITLE_SAFE_WIDTH,
            "height": SUBTITLE_SAFE_HEIGHT,
            "autoOnSubtitleEdit": true,
            "visible": editing,
        },
        "subtitleEditing": editing,
        "subtitleBar": {
            "mode": "none",
            "blackBar": false,
            "preset": null,
            "toggleAllowed": false,
            "blocked": true,
        },
        "subtitles": subtitles,
    })
}

fn subtitle_counter_value(subtitles: &[Value]) -> Value {
    let count = subtitles.len();
    let warn = count >= SUBTITLE_COUNT_WARN;
    let state = if warn {
        "warn"
    } else if (SUBTITLE_COUNT_MIN..=SUBTITLE_COUNT_MAX).contains(&count) {
        "target"
    } else if count > 0 {
        "below"
    } else {
        "empty"
    };
    let label = if warn {
        format!("앰버 경고 · 자막 {count}회 (권장 7~9)")
    } else if (SUBTITLE_COUNT_MIN..=SUBTITLE_COUNT_MAX).contains(&count) {
        format!("절제 OK · 자막 {count}회 (권장 7~9)")
    } else {
        format!("자막 {count}회 (권장 7~9)")
    };
    json!({
        "count": count,
        "min": SUBTITLE_COUNT_MIN,
        "max": SUBTITLE_COUNT_MAX,
        "warnAt": SUBTITLE_COUNT_WARN,
        "state": state,
        "warn": warn,
        "amber": warn,
        "label": label,
    })
}

fn w3_forbidden_audit(state: &Value) -> Value {
    let typo = normalize_typography(state.get("typography"), state.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"));
    let pair: Vec<&str> = typo.get("pair").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
    let calligraphy_default = pair.contains(&"Nanum Pen Script");
    json!({
        "pinkGoldGradient": false,
        "heartIcon": false,
        "calligraphyDefault": calligraphy_default,
        "oneClickAutoEdit": false,
        "blackSubtitleBar": false,
        "accordionCollapsed": typo.get("accordionOpen").and_then(|v| v.as_bool()) == Some(false),
    })
}

fn w3_summary(state: &Value) -> Value {
    let grading = normalize_grading(state.get("grading"));
    let typography = normalize_typography(
        state.get("typography"),
        state.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"),
    );
    let subs = typography.get("subtitles").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let counter = subtitle_counter_value(&subs);
    json!({
        "version": WEDDING_W3_VERSION,
        "gradeFixedOrder": grading["fixedOrder"],
        "grading": grading,
        "typography": {
            "pinned": typography["pinned"],
            "pair": typography["pair"],
            "accordionOpen": typography["accordionOpen"],
            "safeZone": typography["safeZone"],
            "subtitleEditing": typography["subtitleEditing"],
            "subtitleBar": typography["subtitleBar"],
            "subtitleCount": subs.len(),
            "counter": counter,
            "forbiddenDefaults": {
                "pinkGoldGradient": false,
                "heartIcon": false,
                "calligraphyDefault": false,
                "oneClickAutoEdit": false,
            },
        },
    })
}

fn with_w3_normalized(mut v: Value) -> Value {
    let mood_id = v.get("moodId").and_then(|m| m.as_str()).unwrap_or("M1").to_string();
    v["w3Version"] = json!(WEDDING_W3_VERSION);
    v["grading"] = normalize_grading(v.get("grading"));
    v["typography"] = normalize_typography(v.get("typography"), &mood_id);
    if v.get("gradeAppliedClipId").is_none() {
        v["gradeAppliedClipId"] = Value::Null;
    }
    v["w4Version"] = json!(WEDDING_W4_VERSION);
    v["w4"] = normalize_w4_state(v.get("w4"));
    v
}

fn advance_report_generation(w4: &mut Value) {
    let generation = w4["reportGeneration"].as_u64().unwrap_or(0);
    w4["reportGeneration"] = json!(generation.saturating_add(1));
}

fn apply_w4_action(state: &Value, name: &str, action: &Value) -> Result<Value, WeddingError> {
    let mut out = state.clone();
    let mut w4 = normalize_w4_state(out.get("w4"));
    match name {
        "lock_output_preset" | "set_output_preset" => {
            w4["presetLocked"] = json!(true);
            w4["outputPreset"] = w4_preset();
        }
        "set_loudness_report" => {
            let raw = action.get("report").or_else(|| action.get("loudness"));
            if raw.and_then(|v| v.as_object()).is_none() {
                return Err(err(
                    "WEDDING_LOUDNESS_REPORT_INVALID",
                    "loudness report object required",
                    "$.report",
                ));
            }
            w4["loudness"] = normalize_loudness_report(raw);
            w4["report"] = Value::Null;
            w4["w4Export"] = Value::Null;
        }
        "clear_loudness_report" => {
            w4["loudness"] = Value::Null;
            w4["report"] = Value::Null;
            w4["w4Export"] = Value::Null;
        }
        "set_output_report" => {
            let raw = action.get("report").or_else(|| action.get("output"));
            if raw.and_then(|v| v.as_object()).is_none() {
                return Err(err(
                    "WEDDING_OUTPUT_REPORT_INVALID",
                    "output report object required",
                    "$.report",
                ));
            }
            if let Some(report) = raw {
                if let Some(measured) = report.get("ebur128") {
                    let mut normalized = normalize_loudness_report(Some(measured));
                    if normalized.is_object() {
                        let prev = w4.get("loudness").cloned().unwrap_or(Value::Null);
                        if let (Some(dst), Some(src)) =
                            (normalized.as_object_mut(), prev.as_object())
                        {
                            for key in ["masterAssetId", "masterPath", "masterSha256", "normalizedWav", "normalizedWavSha256"] {
                                if let Some(value) = src.get(key)
                                {
                                    dst.insert(key.to_string(), value.clone());
                                }
                            }
                        }
                        w4["loudness"] = normalized;
                    }
                }
                w4["report"] = report.clone();
                w4["w4Export"] = action
                    .get("w4Export")
                    .or_else(|| action.get("export"))
                    .filter(|v| v.is_object())
                    .cloned()
                    .unwrap_or(Value::Null);
            } else {
                w4["report"] = Value::Null;
                w4["w4Export"] = Value::Null;
            }
        }
        "clear_output_report" => {
            w4["report"] = Value::Null;
            w4["w4Export"] = Value::Null;
        }
        _ => {
            return Err(err(
                "WEDDING_W4_ACTION_INVALID",
                format!("unknown W4 action: {name}"),
                "$.action",
            ));
        }
    }
    if matches!(name, "set_loudness_report" | "clear_loudness_report" | "set_output_report" | "clear_output_report") {
        advance_report_generation(&mut w4);
    }
    out["w4Version"] = json!(WEDDING_W4_VERSION);
    out["w4"] = w4;
    Ok(out)
}

fn apply_w3_action(state: &Value, name: &str, action: &Value) -> Result<Value, WeddingError> {
    let mut out = state.clone();
    match name {
        "set_look_lut" | "set_lut_mix" => {
            let mut grading = normalize_grading(out.get("grading"));
            let mode_patch = action.get("mode").and_then(|v| v.as_str());
            let next_mode = match mode_patch {
                Some("color") | Some("bw") => mode_patch.unwrap().to_string(),
                Some(other) => return Err(err("WEDDING_LUT_MODE_INVALID", format!("unknown LUT mode: {other}"), "$.mode")),
                None => grading["lookLut"]["mode"].as_str().unwrap_or("color").to_string(),
            };
            let mix_patch = action.get("mix");
            let next_mix = if let Some(v) = mix_patch {
                let n = v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| {
                    err("WEDDING_LUT_MIX_INVALID", "LUT mix must be a finite number", "$.mix")
                })?;
                snap_lut_mix(n)
            } else if mode_patch.is_some() {
                if next_mode == "bw" { 1.0 } else { 0.7 }
            } else {
                grading["lookLut"]["mix"].as_f64().unwrap_or(0.7)
            };
            if let Some(file) = action.get("file").and_then(|v| v.as_str()) {
                let file = file.trim();
                if !file.ends_with(".cube") {
                    return Err(err("WEDDING_LUT_CUBE_INVALID", "Look LUT must be a .cube file", "$.file"));
                }
                if let Some(size) = action.get("cubeSize").and_then(|v| v.as_i64()) {
                    if size != LUT_CUBE_SIZE {
                        return Err(err("WEDDING_LUT_CUBE_INVALID", format!("Look LUT must be {LUT_CUBE_SIZE}^3"), "$.cubeSize"));
                    }
                }
                grading["lookLut"]["file"] = json!(file);
            }
            grading["lookLut"]["mode"] = json!(next_mode);
            grading["lookLut"]["mix"] = json!(next_mix);
            grading["lookLut"]["cubeSize"] = json!(LUT_CUBE_SIZE);
            grading["lookLut"]["ticks"] = json!(LUT_MIX_TICKS);
            if let Some(applied) = action.get("applied").and_then(|v| v.as_bool()) {
                grading["lookLut"]["applied"] = json!(applied);
            }
            out["grading"] = grading;
        }
        "set_skin_guard" => {
            let mut grading = normalize_grading(out.get("grading"));
            if let Some(enabled) = action.get("enabled").and_then(|v| v.as_bool()) {
                grading["skinGuard"]["enabled"] = json!(enabled);
            }
            if let Some(level) = action.get("level").and_then(|v| v.as_str()) {
                if level != "standard" && level != "strong" {
                    return Err(err("WEDDING_SKIN_GUARD_INVALID", format!("unknown skin guard level: {level}"), "$.level"));
                }
                grading["skinGuard"]["level"] = json!(level);
            }
            out["grading"] = grading;
        }
        "set_film_texture" => {
            let mut grading = normalize_grading(out.get("grading"));
            if action.get("baked").and_then(|v| v.as_bool()) == Some(true) {
                return Err(err("WEDDING_TEXTURE_BAKING_FORBIDDEN", "film texture must stay non-destructive (baking forbidden)", "$.baked"));
            }
            let valid = |v: &str| matches!(v, "off" | "subtle" | "editorial");
            if let Some(grain) = action.get("grain").and_then(|v| v.as_str()) {
                if !valid(grain) {
                    return Err(err("WEDDING_FILM_TEXTURE_INVALID", format!("unknown film texture preset: {grain}"), "$.grain"));
                }
                grading["filmTexture"]["grain"] = json!(grain);
            }
            if let Some(vignette) = action.get("vignette").and_then(|v| v.as_str()) {
                if !valid(vignette) {
                    return Err(err("WEDDING_FILM_TEXTURE_INVALID", format!("unknown film texture preset: {vignette}"), "$.vignette"));
                }
                grading["filmTexture"]["vignette"] = json!(vignette);
            }
            grading["filmTexture"]["separateLayers"] = json!(true);
            grading["filmTexture"]["baked"] = json!(false);
            out["grading"] = grading;
        }
        "apply_grade" => {
            let mut grading = normalize_grading(out.get("grading"));
            grading["lookLut"]["applied"] = json!(true);
            out["grading"] = grading;
            if let Some(clip) = opt_str(action, "clipId", "clip_id") {
                out["gradeAppliedClipId"] = json!(clip);
            }
        }
        "set_subtitle_editing" => {
            let editing = action.get("editing").and_then(|v| v.as_bool()).unwrap_or(false);
            let mut typo = normalize_typography(out.get("typography"), out.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"));
            typo["subtitleEditing"] = json!(editing);
            typo["safeZone"]["visible"] = json!(editing);
            out["typography"] = typo;
        }
        "add_subtitle" => {
            let mut typo = normalize_typography(out.get("typography"), out.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"));
            let text = action.get("text").and_then(|v| v.as_str()).map(|s| s.trim().chars().take(200).collect::<String>()).unwrap_or_default();
            if text.is_empty() {
                return Err(err("WEDDING_SUBTITLE_INVALID", "subtitle text required", "$.text"));
            }
            let mut subs = typo.get("subtitles").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            let id = action.get("id").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("sub-{}", subs.len() + 1));
            subs.retain(|s| s.get("id").and_then(|v| v.as_str()) != Some(id.as_str()));
            let slot_id = action.get("slotId").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
            subs.push(json!({ "id": id, "text": text, "slotId": slot_id }));
            typo["subtitles"] = json!(subs);
            out["typography"] = typo;
        }
        "remove_subtitle" => {
            let id = action.get("id").and_then(|v| v.as_str()).ok_or_else(|| err("WEDDING_SUBTITLE_INVALID", "subtitle id required", "$.id"))?;
            let mut typo = normalize_typography(out.get("typography"), out.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"));
            let mut subs = typo.get("subtitles").and_then(|v| v.as_array()).cloned().unwrap_or_default();
            subs.retain(|s| s.get("id").and_then(|v| v.as_str()) != Some(id));
            typo["subtitles"] = json!(subs);
            out["typography"] = typo;
        }
        "clear_subtitles" => {
            let mut typo = normalize_typography(out.get("typography"), out.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"));
            typo["subtitles"] = json!([]);
            out["typography"] = typo;
        }
        "set_font_accordion" => {
            let open = action.get("open").and_then(|v| v.as_bool()).unwrap_or(false);
            let mut typo = normalize_typography(out.get("typography"), out.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"));
            typo["accordionOpen"] = json!(open);
            out["typography"] = typo;
        }
        "set_font_pair" => {
            let pair = action.get("pair").and_then(|v| v.as_array()).filter(|a| a.len() == 2 && a.iter().all(|x| x.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false))).ok_or_else(|| err("WEDDING_FONT_PAIR_INVALID", "font pair must be two font family names", "$.pair"))?;
            let mut typo = normalize_typography(out.get("typography"), out.get("moodId").and_then(|v| v.as_str()).unwrap_or("M1"));
            typo["pair"] = json!([pair[0].as_str().unwrap().trim(), pair[1].as_str().unwrap().trim()]);
            typo["pinned"] = json!(true);
            out["typography"] = typo;
        }
        _ => return Err(err("WEDDING_ACTION_INVALID", format!("unknown W3 action: {name}"), "$.action")),
    }
    Ok(with_w3_normalized(out))
}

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
        "w3Version": WEDDING_W3_VERSION,
        "grading": default_grading(),
        "typography": default_typography(id),
        "gradeAppliedClipId": null,
        "w4Version": WEDDING_W4_VERSION,
        "w4": default_w4_state(),
    }))
}

impl Default for WeddingState {
    fn default() -> Self {
        initial_state("M1")
    }
}

impl WeddingState {
    pub(crate) fn clear_measurement(&mut self) {
        let w4 = &mut self.0["w4"];
        if !w4["loudness"].is_null() || !w4["report"].is_null() || !w4["w4Export"].is_null() {
            advance_report_generation(w4);
            w4["loudness"] = Value::Null;
            w4["report"] = Value::Null;
            w4["w4Export"] = Value::Null;
        }
    }

    pub fn refresh_measurement(&mut self, project: &montacut_ir::model::Project, root: &Path, store: &Path) {
        let report = &self.0["w4"]["loudness"];
        if crate::wedding_output::validate_measured_report(project, root, store, report).is_err() {
            self.clear_measurement();
        }
    }

    pub fn load_from_store_dir(store_dir: Option<&Path>, project: &montacut_ir::model::Project, root: Option<&Path>) -> Self {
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
            Ok(v) if v.get("kind").and_then(|k| k.as_str()) == Some(WEDDING_KIND) => {
                let mut state = WeddingState(with_w3_normalized(v));
                if let Some(root) = root {
                    state.refresh_measurement(project, root, dir);
                } else {
                    state.clear_measurement();
                }
                state
            },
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
    let mut typo = normalize_typography(out.get("typography"), mood_id);
    let pair = font_pair(mood_id);
    typo["pair"] = json!([pair[0], pair[1]]);
    out["typography"] = typo;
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

fn w4_summary(
    state: &Value,
    workflow: Option<&crate::workflow_host::WorkflowState>,
) -> Value {
    let w4 = normalize_w4_state(state.get("w4"));
    let report = w4.get("report").cloned().unwrap_or(Value::Null);
    let report_passed = report.get("pass").and_then(|v| v.as_bool()).unwrap_or(false);
    let loudness_passed = w4
        .get("loudness")
        .and_then(|v| v.get("pass"))
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let precheck = workflow.map(|wf| build_output_precheck(state, wf, None));
    let output_blocked = precheck
        .as_ref()
        .and_then(|check| check.get("ok"))
        .and_then(|ok| ok.as_bool())
        .map(|ok| !ok)
        .unwrap_or(!loudness_passed);
    json!({
        "version": WEDDING_W4_VERSION,
        "presetLocked": true,
        "preset": w4["outputPreset"],
        "pendingApproval": {
            "blackLeader": true,
            "loudness": true,
            "safeZone": true,
            "source": W4_PENDING_APPROVAL,
        },
        "loudness": w4["loudness"],
        "report": report,
        "w4Export": w4["w4Export"],
        "outputPassed": report_passed,
        "precheck": precheck,
        "outputBlocked": output_blocked,
    })
}

fn get_i64(v: &Value, ptr: &str) -> Option<i64> {
    v.pointer(ptr).and_then(|x| x.as_i64())
}

pub fn build_output_precheck(state: &Value, workflow: &crate::workflow_host::WorkflowState, timeline_subtitle_count: Option<usize>) -> Value {
    let cuts_len = workflow.cuts.len();
    let passed_cuts = workflow
        .cuts
        .iter()
        .filter(|c| c.state == "approved" || c.state == "fallback")
        .count();
    let unpassed = cuts_len.saturating_sub(passed_cuts);
    let cuts_pass = cuts_len > 0 && unpassed == 0;

    let slots = state.get("slots").and_then(|v| v.as_array());
    let first_start = slots
        .and_then(|a| a.first())
        .and_then(|s| s.get("startFrame"))
        .and_then(|v| v.as_i64());
    let last_end = slots
        .and_then(|a| a.last())
        .and_then(|s| s.get("endFrame"))
        .and_then(|v| v.as_i64());
    let total_frames = get_i64(state, "/output/totalFrames").unwrap_or(0);
    let black_pass = get_i64(state, "/output/blackLeaderSecondsBefore") == Some(LEADER_SECONDS)
        && get_i64(state, "/output/blackLeaderSecondsAfter") == Some(LEADER_SECONDS)
        && get_i64(state, "/output/leaderBeforeFrames") == Some(LEADER_FRAMES)
        && get_i64(state, "/output/leaderAfterFrames") == Some(LEADER_FRAMES)
        && total_frames == TOTAL_FRAMES
        && first_start == Some(LEADER_FRAMES)
        && last_end == Some(TOTAL_FRAMES - LEADER_FRAMES)
        && total_frames - last_end.unwrap_or(0) == LEADER_FRAMES;

    let safe_percent = get_i64(state, "/typography/safeZone/percent");
    let safe_width = get_i64(state, "/typography/safeZone/width");
    let safe_height = get_i64(state, "/typography/safeZone/height");
    let safe_auto = state
        .pointer("/typography/safeZone/autoOnSubtitleEdit")
        .and_then(|v| v.as_bool());
    let safe_pass = safe_percent == Some(SUBTITLE_SAFE_PERCENT)
        && safe_width == Some(SUBTITLE_SAFE_WIDTH)
        && safe_height == Some(SUBTITLE_SAFE_HEIGHT)
        && safe_auto == Some(true);

    let subtitle_count = timeline_subtitle_count.unwrap_or_else(|| {
        state
            .pointer("/typography/subtitles")
            .and_then(|v| v.as_array())
            .map(|a| a.len())
            .unwrap_or(0)
    });
    let subtitle_warn = subtitle_count >= SUBTITLE_COUNT_WARN;
    let subtitle_pass = !subtitle_warn;

    let loudness = normalize_loudness_report(state.pointer("/w4/loudness"));
    let loud_i = json_num(loudness.get("integratedLufs"));
    let loud_tp = json_num(loudness.get("truePeakDbtp"));
    let loud_declared = loudness.get("pass").and_then(|v| v.as_bool()).unwrap_or(false);
    let loud_pass = loud_declared
        && loud_i.is_some_and(|i| (i + 14.0).abs() <= 1.0 + 1e-9)
        && loud_tp.is_some_and(|tp| tp <= -1.0 + 1e-9);

    let checks = vec![
        json!({
            "id": "cuts",
            "label": "미통과 컷 0건",
            "pass": cuts_pass,
            "detail": if cuts_len > 0 { format!("통과/폴백 {passed_cuts}/{cuts_len}") } else { "워크플로우 컷 없음".into() },
            "reason": if cuts_pass { Value::Null } else if cuts_len == 0 { json!("워크플로우 컷이 없습니다") } else { json!(format!("미통과 컷 {unpassed}건 (통과/폴백 {passed_cuts}/{cuts_len})")) },
        }),
        json!({
            "id": "blackLeader",
            "label": "블랙리더 앞뒤 각 3초",
            "pass": black_pass,
            "detail": format!("앞 {LEADER_SECONDS}초({LEADER_FRAMES}f) · 뒤 {LEADER_SECONDS}초({LEADER_FRAMES}f)"),
            "reason": if black_pass { Value::Null } else { json!("블랙리더 3s×2(72f+72f) 또는 141s/3384f 규격이 아닙니다") },
        }),
        json!({
            "id": "safeZone",
            "label": "세이프존 15% (1344×756)",
            "pass": safe_pass,
            "detail": format!("{}% · {}×{}", safe_percent.unwrap_or(0), safe_width.unwrap_or(0), safe_height.unwrap_or(0)),
            "reason": if safe_pass { Value::Null } else { json!("자막 세이프존 15%(1344×756) 설정이 아닙니다") },
        }),
        json!({
            "id": "subtitleCounter",
            "label": "자막 카운터",
            "pass": subtitle_pass,
            "detail": format!("자막 {subtitle_count}회 (권장 7~9)"),
            "reason": if subtitle_pass { Value::Null } else { json!(format!("자막 {subtitle_count}회 — {SUBTITLE_COUNT_WARN}회 이상 앰버 경고")) },
        }),
        json!({
            "id": "loudness",
            "label": "라우드니스 -14 LUFS ±1.0 · TP ≤ -1.0 dBTP",
            "pass": loud_pass,
            "detail": match (loud_i, loud_tp) {
                (Some(i), Some(tp)) => format!("I {:.1} LUFS · TP {:.1} dBTP", i, tp),
                _ => "측정 리포트 없음".into(),
            },
            "reason": if loud_pass { Value::Null } else if loud_i.is_some() && loud_tp.is_some() {
                json!(format!("라우드니스 기준 미달 (I {} LUFS / TP {} dBTP)", loud_i.unwrap(), loud_tp.unwrap()))
            } else {
                json!("라우드니스 측정·정규화 미실행")
            },
        }),
    ];
    let reasons: Vec<Value> = checks
        .iter()
        .filter(|c| c.get("pass").and_then(|v| v.as_bool()) != Some(true))
        .filter_map(|c| c.get("reason").cloned())
        .filter(|v| !v.is_null())
        .collect();
    let passed = checks
        .iter()
        .filter(|c| c.get("pass").and_then(|v| v.as_bool()) == Some(true))
        .count();
    json!({
        "ok": reasons.is_empty(),
        "passed": passed,
        "total": checks.len(),
        "checks": checks,
        "reasons": reasons,
        "presetLocked": true,
        "preset": w4_preset(),
        "checkedAt": Value::Null,
    })
}

pub fn wedding_summary(state: &Value) -> Value {
    wedding_summary_with_workflow(state, None)
}

pub fn wedding_summary_with_workflow(
    state: &Value,
    workflow: Option<&crate::workflow_host::WorkflowState>,
) -> Value {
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
        "w3": w3_summary(state),
        "w4": w4_summary(state, workflow),
        "forbiddenAudit": w3_forbidden_audit(state),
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
        "set_look_lut" | "set_lut_mix" | "set_skin_guard" | "set_film_texture" | "apply_grade"
        | "set_subtitle_editing" | "add_subtitle" | "remove_subtitle" | "clear_subtitles"
        | "set_font_accordion" | "set_font_pair" => {
            let next = apply_w3_action(state, name.as_str(), action)?;
            Ok(WeddingOutcome { state: WeddingState(next), workflow_cuts: None, reset_workflow: false })
        }
        "lock_output_preset" | "set_output_preset" | "set_loudness_report"
        | "clear_loudness_report" | "set_output_report" | "clear_output_report" => {
            let next = apply_w4_action(state, name.as_str(), action)?;
            Ok(WeddingOutcome { state: WeddingState(next), workflow_cuts: None, reset_workflow: false })
        }
        "reset" => {
            let mood_id = opt_str(action, "moodId", "mood_id").unwrap_or_else(|| "M1".into());
            let mut next = initial_state(&mood_id);
            // Keep the report generation monotonic across reset so a render
            // started before it can never match the fresh state (ABA).
            next.0["w4"]["reportGeneration"] = json!(
                state["w4"]["reportGeneration"].as_u64().unwrap_or(0).saturating_add(1)
            );
            Ok(WeddingOutcome {
                state: next,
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
    fn w3_grading_fixed_block_lut_mix_skin_and_texture() {
        let state = WeddingState::default();
        assert_eq!(state.0.pointer("/grading/fixedOrder/0").and_then(|v| v.as_str()), Some("lookLut"));
        assert_eq!(state.0.pointer("/grading/fixedOrder/2").and_then(|v| v.as_str()), Some("filmTexture"));
        assert_eq!(state.0.pointer("/grading/lookLut/cubeSize").and_then(|v| v.as_i64()), Some(33));
        assert_eq!(state.0.pointer("/grading/lookLut/mode").and_then(|v| v.as_str()), Some("color"));
        assert_eq!(state.0.pointer("/grading/lookLut/mix").and_then(|v| v.as_f64()), Some(0.7));
        assert_eq!(state.0.pointer("/grading/skinGuard/enabled").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(state.0.pointer("/grading/skinGuard/level").and_then(|v| v.as_str()), Some("standard"));
        assert_eq!(state.0.pointer("/grading/filmTexture/baked").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(state.0.pointer("/grading/filmTexture/separateLayers").and_then(|v| v.as_bool()), Some(true));

        let snap = apply_action(&state, &json!({ "action": "set_look_lut", "mix": 0.72 })).unwrap();
        assert_eq!(snap.state.0.pointer("/grading/lookLut/mix").and_then(|v| v.as_f64()), Some(0.7));
        let bw = apply_action(&state, &json!({ "action": "set_look_lut", "mode": "bw" })).unwrap();
        assert_eq!(bw.state.0.pointer("/grading/lookLut/mode").and_then(|v| v.as_str()), Some("bw"));
        assert_eq!(bw.state.0.pointer("/grading/lookLut/mix").and_then(|v| v.as_f64()), Some(1.0));
        let strong = apply_action(&state, &json!({ "action": "set_skin_guard", "level": "strong" })).unwrap();
        assert_eq!(strong.state.0.pointer("/grading/skinGuard/level").and_then(|v| v.as_str()), Some("strong"));
        let tex = apply_action(&state, &json!({ "action": "set_film_texture", "grain": "subtle", "vignette": "editorial" })).unwrap();
        assert_eq!(tex.state.0.pointer("/grading/filmTexture/grain").and_then(|v| v.as_str()), Some("subtle"));
        assert_eq!(tex.state.0.pointer("/grading/filmTexture/vignette").and_then(|v| v.as_str()), Some("editorial"));
        let baked = apply_action(&state, &json!({ "action": "set_film_texture", "baked": true }));
        assert_eq!(baked.err().unwrap().code, "WEDDING_TEXTURE_BAKING_FORBIDDEN");
        let bad_mix = apply_action(&state, &json!({ "action": "set_look_lut", "mix": "nope" }));
        assert_eq!(bad_mix.err().unwrap().code, "WEDDING_LUT_MIX_INVALID");
    }

    #[test]
    fn w3_typography_safe_zone_and_subtitle_counter() {
        let state = WeddingState::default();
        assert_eq!(state.0.pointer("/typography/pair/0").and_then(|v| v.as_str()), Some("Noto Serif KR"));
        assert_eq!(state.0.pointer("/typography/pair/1").and_then(|v| v.as_str()), Some("Cormorant"));
        assert_eq!(state.0.pointer("/typography/accordionOpen").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(state.0.pointer("/typography/safeZone/width").and_then(|v| v.as_i64()), Some(1344));
        assert_eq!(state.0.pointer("/typography/safeZone/height").and_then(|v| v.as_i64()), Some(756));
        assert_eq!(state.0.pointer("/typography/safeZone/visible").and_then(|v| v.as_bool()), Some(false));
        let editing = apply_action(&state, &json!({ "action": "set_subtitle_editing", "editing": true })).unwrap();
        assert_eq!(editing.state.0.pointer("/typography/safeZone/visible").and_then(|v| v.as_bool()), Some(true));
        let mut cur = editing.state;
        for i in 1..=9 {
            cur = apply_action(&cur, &json!({ "action": "add_subtitle", "id": format!("s{i}"), "text": format!("자막 {i}"), "slotId": "S02" })).unwrap().state;
        }
        let summary9 = wedding_summary(&cur.0);
        assert_eq!(summary9.pointer("/w3/typography/counter/count").and_then(|v| v.as_u64()), Some(9));
        assert_eq!(summary9.pointer("/w3/typography/counter/state").and_then(|v| v.as_str()), Some("target"));
        cur = apply_action(&cur, &json!({ "action": "add_subtitle", "id": "s10", "text": "자막 10", "slotId": "S02" })).unwrap().state;
        let summary10 = wedding_summary(&cur.0);
        assert_eq!(summary10.pointer("/w3/typography/counter/warn").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(summary10.pointer("/w3/typography/counter/amber").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(summary10.pointer("/forbiddenAudit/calligraphyDefault").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(summary10.pointer("/forbiddenAudit/oneClickAutoEdit").and_then(|v| v.as_bool()), Some(false));
        let m2 = apply_action(&state, &json!({ "action": "select_mood", "moodId": "M2" })).unwrap();
        assert_eq!(m2.state.0.pointer("/typography/pair/0").and_then(|v| v.as_str()), Some("Noto Serif KR"));
        assert_eq!(m2.state.0.pointer("/typography/pair/1").and_then(|v| v.as_str()), Some("Cormorant"));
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
        let project = crate::u08_harness::assemble_htp_chorus_v0_project(Vec::new(), "w4");
        let loaded = WeddingState::load_from_store_dir(Some(&dir), &project, Some(&dir));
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
    #[test]
    fn wedding_report_generation_survives_normalization() {
        let mut state = json!({"w4":{}});
        assert_eq!(normalize_w4_state(state.get("w4"))["reportGeneration"], 0);
        for (index, name) in ["set_loudness_report", "set_output_report", "clear_output_report", "clear_loudness_report"].iter().enumerate() {
            state = apply_w4_action(&state, name, &json!({"report":{"pass":true}})).unwrap();
            assert_eq!(normalize_w4_state(state.get("w4"))["reportGeneration"], index + 1);
        }
        let mut sidecar = WeddingState(state);
        sidecar.clear_measurement();
        assert_eq!(sidecar.0["w4"]["reportGeneration"], 4);
        sidecar.0["w4"]["report"] = json!({});
        sidecar.clear_measurement();
        assert_eq!(sidecar.0["w4"]["reportGeneration"], 5);
        let reset = apply_action(&sidecar, &json!({"action":"reset"})).unwrap();
        assert_eq!(reset.state.0["w4"]["reportGeneration"], 6);
        assert!(reset.state.0["w4"]["report"].is_null());
    }

    #[test]
    fn w4_output_preset_precheck_and_persistence() {
        let state = WeddingState::default();
        assert_eq!(state.0.pointer("/w4/presetLocked").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(state.0.pointer("/w4/outputPreset/video/profile").and_then(|v| v.as_str()), Some("High"));
        assert_eq!(state.0.pointer("/w4/outputPreset/video/levelNumber").and_then(|v| v.as_i64()), Some(42));
        assert_eq!(state.0.pointer("/w4/outputPreset/video/bitrateMbps").and_then(|v| v.as_i64()), Some(18));
        assert_eq!(state.0.pointer("/w4/outputPreset/audio/bitrateKbps").and_then(|v| v.as_i64()), Some(320));
        assert_eq!(state.0.pointer("/w4/outputPreset/blackLeader/beforeFrames").and_then(|v| v.as_i64()), Some(72));
        assert_eq!(state.0.pointer("/w4/outputPreset/loudness/source").and_then(|v| v.as_str()), Some(W4_PENDING_APPROVAL));

        let cur = created();
        let cuts = build_workflow_cuts(&cur.0);
        let mut wf = crate::workflow_host::workflow_from_cuts(&cuts, Some("wedding-synthetic-w2"));
        for cut in &mut wf.cuts {
            cut.state = "approved".into();
        }
        let mut s = cur;
        for i in 1..=8 {
            s = apply_action(&s, &json!({"action":"add_subtitle","id":format!("s{i}"),"text":format!("자막 {i}"),"slotId":"S02"})).unwrap().state;
        }
        let before = build_output_precheck(&s.0, &wf, None);
        assert_eq!(before.get("ok").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(before.pointer("/checks/0/pass").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(before.pointer("/checks/4/pass").and_then(|v| v.as_bool()), Some(false));

        let with_loud = apply_action(&s, &json!({
            "action": "set_loudness_report",
            "report": {
                "source": "ebur128",
                "output": {"integratedLufs": -14.1, "truePeakDbtp": -2.5, "lra": 1.0},
                "integratedLufs": -14.1,
                "truePeakDbtp": -2.5,
                "pass": true
            }
        })).unwrap().state;
        let after = build_output_precheck(&with_loud.0, &wf, None);
        assert_eq!(after.get("ok").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(after.get("passed").and_then(|v| v.as_u64()), Some(5));
        let dir = std::env::temp_dir().join(format!(
            "montacut-wedding-w4-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let master = dir.join("master.wav");
        let mut project: montacut_ir::model::Project = serde_json::from_str(include_str!(
            "../../fixtures/synthetic/exchange/mv_v0.project.json"
        )).unwrap();
        project.timeline = crate::u08_harness::assemble_htp_chorus_v0_project(Vec::new(), "w4").timeline;
        project.assets[0].asset_id = project.timeline.clips[0].asset_id.clone();
        project.assets.truncate(1);
        project.assets[0].media_kind = montacut_ir::model::MediaKind::Audio;
        project.assets[0].role = montacut_ir::model::AssetRole::MasterAudio;
        project.assets[0].rel_path = "master.wav".into();
        let measurement = dir.canonicalize().unwrap().join("w4-1-2-0");
        fs::create_dir(&measurement).unwrap();
        let wav = measurement.join("wedding_w4_master_norm.wav");
        fs::write(&master, b"master").unwrap();
        fs::write(&wav, b"normalized").unwrap();
        let mut with_loud = with_loud;
        let loud = &mut with_loud.0["w4"]["loudness"];
        loud["masterPath"] = json!("master.wav");
        loud["masterAssetId"] = json!(project.assets[0].asset_id);
        loud["masterSha256"] = json!(montacut_media::probe::hash_file_streaming(&master).unwrap());
        loud["normalizedWav"] = json!(wav);
        loud["normalizedWavSha256"] = json!(montacut_media::probe::hash_file_streaming(&wav).unwrap());
        let with_report = apply_action(&with_loud, &json!({
            "action": "set_output_report",
            "report": {"ok": true, "pass": true, "outputPath": "/tmp/wedding_w4_final.mp4", "ebur128": {"integratedLufs": -14.05, "truePeakDbtp": -2.4, "pass": true}}
        })).unwrap().state;
        let summary = wedding_summary(&with_report.0);
        assert_eq!(summary.pointer("/w4/outputPassed").and_then(|v| v.as_bool()), Some(true));
        let locked = apply_action(&with_report, &json!({"action":"lock_output_preset"})).unwrap().state;
        assert_eq!(locked.0.pointer("/w4/outputPreset/locked").and_then(|v| v.as_bool()), Some(true));

        with_report.save_atomic(Some(&dir)).unwrap();
        let loaded = WeddingState::load_from_store_dir(Some(&dir), &project, Some(&dir));
        assert_eq!(loaded.0.pointer("/w4/loudness/pass").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(build_output_precheck(&loaded.0, &wf, None)["ok"], true);
        for (key, path) in [
            ("masterPath", json!(master)), ("masterPath", json!("../master.wav")),
            ("normalizedWav", json!(master)), ("normalizedWav", json!("wedding_w4_master_norm.wav")),
            ("masterAssetId", json!("missing")),
        ] {
            let mut unsafe_state = with_report.clone();
            unsafe_state.0["w4"]["loudness"][key] = path;
            unsafe_state.save_atomic(Some(&dir)).unwrap();
            let restored = WeddingState::load_from_store_dir(Some(&dir), &project, Some(&dir));
            assert!(restored.0["w4"]["loudness"].is_null());
            assert!(restored.0["w4"]["report"].is_null());
            assert_eq!(w4_summary(&restored.0, None)["outputPassed"], false);
        }
        with_report.save_atomic(Some(&dir)).unwrap();
        for file in [&master, &wav] {
            let original = fs::read(file).unwrap();
            fs::remove_file(file).unwrap();
            let stale = WeddingState::load_from_store_dir(Some(&dir), &project, Some(&dir));
            assert!(stale.0["w4"]["loudness"].is_null());
            assert!(stale.0["w4"]["report"].is_null());
            assert_eq!(w4_summary(&stale.0, None)["outputPassed"], false);
            assert_eq!(build_output_precheck(&stale.0, &wf, None)["ok"], false);
            fs::write(file, b"changed").unwrap();
            assert!(WeddingState::load_from_store_dir(Some(&dir), &project, Some(&dir)).0["w4"]["loudness"].is_null());
            fs::write(file, original).unwrap();
        }
        let mut with_report = with_report;
        with_report.0["w4"].as_object_mut().unwrap().remove("loudness");
        with_report.save_atomic(Some(&dir)).unwrap();
        assert!(WeddingState::load_from_store_dir(Some(&dir), &project, Some(&dir)).0["w4"]["loudness"].is_null());
        assert_eq!(loaded.0.pointer("/w4/report/pass").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(loaded.0.pointer("/w4/outputPreset/video/levelNumber").and_then(|v| v.as_i64()), Some(42));
        let _ = fs::remove_dir_all(&dir);
    }

}
