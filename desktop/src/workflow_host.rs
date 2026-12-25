//! Montacut W1 workflow host — 생성→검수→편집 상태기계, FCP handoff, 사람 게이트.
//!
//! Mirrors `src/modules/montacut-workflow.mjs`. State persists as an atomic
//! sidecar (`store_dir/workflow_state.json`) and does not mutate project IR.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

pub const WORKFLOW_KIND: &str = "montacut.workflow";
pub const WORKFLOW_VERSION: u32 = 1;
pub const WORKFLOW_SCHEMA: &str = "fcp.handoff.json";
pub const MAX_REGENERATIONS: u32 = 3;
pub const PENDING_VISUAL_APPROVAL: &str = "PENDING_OWNER_VISUAL_APPROVAL";
pub const WORKFLOW_SIDECAR_FILENAME: &str = "workflow_state.json";
pub const WORKFLOW_SIDECAR_SCHEMA: &str = "montacut-workflow-sidecar/0.1.0";

pub const STAGES: [&str; 4] = ["brief", "slate", "edit", "deliver"];
pub const CUT_STATES: [&str; 6] = [
    "unborn",
    "generating",
    "review_pending",
    "approved",
    "regenerating",
    "fallback",
];
pub const DEFECT_CHIPS: [&str; 5] = [
    "face_off",
    "stiff_expression",
    "hand_costume_error",
    "framing_margin",
    "motion_excess",
];

#[derive(Debug, Clone, Serialize)]
pub struct WorkflowError {
    pub code: String,
    pub message: String,
    pub path: String,
}

impl WorkflowError {
    pub fn new(code: &str, message: impl Into<String>, path: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            path: path.into(),
        }
    }
}

fn err(code: &str, message: impl Into<String>, path: impl Into<String>) -> WorkflowError {
    WorkflowError::new(code, message, path)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeZoneSetting {
    pub unit: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub source: String,
    pub pending_approval: bool,
}

impl Default for SafeZoneSetting {
    fn default() -> Self {
        Self {
            unit: "normalized".into(),
            x: 0.08,
            y: 0.08,
            w: 0.84,
            h: 0.84,
            source: PENDING_VISUAL_APPROVAL.into(),
            pending_approval: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoudnessSetting {
    pub target_lufs: f64,
    pub true_peak_dbfs: f64,
    pub tolerance_lufs: f64,
    pub source: String,
    pub pending_approval: bool,
}

impl Default for LoudnessSetting {
    fn default() -> Self {
        Self {
            target_lufs: -14.0,
            true_peak_dbfs: -1.0,
            tolerance_lufs: 1.0,
            source: PENDING_VISUAL_APPROVAL.into(),
            pending_approval: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlackLeaderSetting {
    pub frames: i64,
    pub fps: i64,
    pub seconds: f64,
    pub source: String,
    pub pending_approval: bool,
}

impl Default for BlackLeaderSetting {
    fn default() -> Self {
        Self {
            frames: 12,
            fps: 30,
            seconds: 0.4,
            source: PENDING_VISUAL_APPROVAL.into(),
            pending_approval: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoodLutSetting {
    pub id: String,
    pub intensity: f64,
    pub source: String,
    pub pending_approval: bool,
}

impl Default for MoodLutSetting {
    fn default() -> Self {
        Self {
            id: "wedding-mood-pending".into(),
            intensity: 0.5,
            source: PENDING_VISUAL_APPROVAL.into(),
            pending_approval: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowSettings {
    pub fps: i64,
    pub safe_zone: SafeZoneSetting,
    pub loudness: LoudnessSetting,
    pub black_leader: BlackLeaderSetting,
    pub mood_lut: MoodLutSetting,
}

impl Default for WorkflowSettings {
    fn default() -> Self {
        Self {
            fps: 30,
            safe_zone: SafeZoneSetting::default(),
            loudness: LoudnessSetting::default(),
            black_leader: BlackLeaderSetting::default(),
            mood_lut: MoodLutSetting::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionRequest {
    #[serde(default)]
    pub defect_chips: Vec<String>,
    #[serde(default)]
    pub memo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowCutVersion {
    pub version: u32,
    pub file: Option<String>,
    pub thumbnail: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub defect_chips: Vec<String>,
    #[serde(default)]
    pub memo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowCut {
    pub slot_id: String,
    pub cut_id: String,
    pub title: String,
    pub state: String,
    pub beat_index: i64,
    pub duration_frames: i64,
    pub file: Option<String>,
    pub thumbnail: Option<String>,
    pub fallback_still: String,
    pub version: u32,
    pub revision_count: u32,
    #[serde(default)]
    pub defect_chips: Vec<String>,
    #[serde(default)]
    pub memo: String,
    pub approved_by: Option<String>,
    pub fallback_selected: bool,
    #[serde(default)]
    pub versions: Vec<WorkflowCutVersion>,
    #[serde(default)]
    pub last_revision: Option<RevisionRequest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowQueueItem {
    pub id: String,
    pub slot_id: String,
    pub version: u32,
    pub kind: String,
    #[serde(default)]
    pub defect_chips: Vec<String>,
    #[serde(default)]
    pub memo: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowFinalize {
    pub done: bool,
    pub by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowDeliver {
    pub done: bool,
    pub by: Option<String>,
    #[serde(default)]
    pub manifest: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowState {
    pub version: u32,
    pub kind: String,
    pub project_id: Option<String>,
    pub stage: String,
    pub max_regenerations: u32,
    pub settings: WorkflowSettings,
    #[serde(default)]
    pub cuts: Vec<WorkflowCut>,
    #[serde(default)]
    pub queue: Vec<WorkflowQueueItem>,
    #[serde(default)]
    pub finalize: WorkflowFinalize,
    #[serde(default)]
    pub deliver: WorkflowDeliver,
}

impl Default for WorkflowState {
    fn default() -> Self {
        Self {
            version: WORKFLOW_VERSION,
            kind: WORKFLOW_KIND.into(),
            project_id: None,
            stage: "brief".into(),
            max_regenerations: MAX_REGENERATIONS,
            settings: WorkflowSettings::default(),
            cuts: Vec::new(),
            queue: Vec::new(),
            finalize: WorkflowFinalize::default(),
            deliver: WorkflowDeliver::default(),
        }
    }
}

impl WorkflowState {
    pub fn load_from_store_dir(store_dir: Option<&Path>) -> Self {
        let Some(dir) = store_dir else {
            return Self::default();
        };
        let path = dir.join(WORKFLOW_SIDECAR_FILENAME);
        if !path.exists() {
            return Self::default();
        }
        match fs::read(&path)
            .map_err(|e| e.to_string())
            .and_then(|bytes| serde_json::from_slice::<Self>(&bytes).map_err(|e| e.to_string()))
        {
            Ok(state) => state,
            Err(e) => {
                eprintln!(
                    "[workflow_host] failed to read {}: {e}; starting empty workflow state",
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
        let target = dir.join(WORKFLOW_SIDECAR_FILENAME);
        let tmp = dir.join(format!(
            ".{WORKFLOW_SIDECAR_FILENAME}.tmp.{}",
            std::process::id()
        ));
        let bytes = serde_json::to_vec_pretty(self)
            .map_err(|e| format!("serialize workflow state: {e}"))?;
        {
            let mut f = File::create(&tmp)
                .map_err(|e| format!("create tmp workflow state {}: {e}", tmp.display()))?;
            f.write_all(&bytes)
                .map_err(|e| format!("write tmp workflow state: {e}"))?;
            f.sync_all()
                .map_err(|e| format!("sync tmp workflow state: {e}"))?;
        }
        fs::rename(&tmp, &target)
            .map_err(|e| format!("rename {} -> {}: {e}", tmp.display(), target.display()))?;
        Ok(())
    }
}

pub fn is_cut_passed(cut: &WorkflowCut) -> bool {
    cut.state == "approved" || cut.state == "fallback"
}

pub fn can_regenerate(cut: &WorkflowCut, max: u32) -> bool {
    cut.state == "review_pending" && cut.revision_count < max
}

pub fn fallback_bar_visible(cut: &WorkflowCut, max: u32) -> bool {
    !is_cut_passed(cut) && cut.revision_count >= max
}

fn opt_str(v: &Value, camel: &str, snake: &str) -> Option<String> {
    v.get(camel)
        .or_else(|| v.get(snake))
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
}

fn req_slot(action: &Value) -> Result<String, WorkflowError> {
    opt_str(action, "slotId", "slot_id")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| err("WORKFLOW_SLOT_INVALID", "slotId required", "$.slotId"))
}

fn cut_index(state: &WorkflowState, slot_id: &str) -> Result<usize, WorkflowError> {
    state
        .cuts
        .iter()
        .position(|c| c.slot_id == slot_id)
        .ok_or_else(|| {
            err(
                "WORKFLOW_SLOT_INVALID",
                format!("unknown slotId: {slot_id}"),
                "$.slotId",
            )
        })
}

fn normalize_defects(raw: Option<&Value>, path: &str) -> Result<Vec<String>, WorkflowError> {
    let Some(value) = raw else {
        return Ok(Vec::new());
    };
    if value.is_null() {
        return Ok(Vec::new());
    }
    let arr = value
        .as_array()
        .ok_or_else(|| err("WORKFLOW_DEFECT_INVALID", "defect chips array required", path))?;
    let mut out = Vec::new();
    for (i, item) in arr.iter().enumerate() {
        let Some(id) = item.as_str() else {
            return Err(err(
                "WORKFLOW_DEFECT_INVALID",
                "defect chip string required",
                format!("{path}[{i}]"),
            ));
        };
        if !DEFECT_CHIPS.contains(&id) {
            return Err(err(
                "WORKFLOW_DEFECT_INVALID",
                format!("unknown defect chip: {id}"),
                format!("{path}[{i}]"),
            ));
        }
        if !out.iter().any(|x| x == id) {
            out.push(id.to_string());
        }
    }
    Ok(out)
}

fn make_thumbnail(slot_id: &str, hue: u32) -> String {
    let svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"160\" height=\"90\"><rect width=\"160\" height=\"90\" fill=\"hsl({hue} 42% 28%)\"/><rect x=\"8\" y=\"8\" width=\"144\" height=\"74\" fill=\"none\" stroke=\"rgba(255,255,255,.55)\" stroke-width=\"2\"/><text x=\"12\" y=\"78\" font-family=\"sans-serif\" font-size=\"14\" fill=\"#fff\">{slot_id}</text></svg>"
    );
    format!("data:image/svg+xml;charset=utf-8,{}", url_encode(&svg))
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        let c = b as char;
        if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~') {
            out.push(c);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn synthetic_cut(n: u32) -> WorkflowCut {
    let slot_id = format!("W{:02}", n);
    let state = match n {
        1 => "unborn",
        2 => "generating",
        3 => "review_pending",
        4 => "approved",
        5 => "regenerating",
        _ => "fallback",
    };
    let mut cut = WorkflowCut {
        slot_id: slot_id.clone(),
        cut_id: slot_id.clone(),
        title: format!("합성 컷 {n}"),
        state: state.into(),
        beat_index: ((n - 1) * 4) as i64,
        duration_frames: 30 + (n as i64) * 15,
        file: None,
        thumbnail: Some(make_thumbnail(&slot_id, n * 48)),
        fallback_still: format!("stills/{slot_id}_fallback.jpg"),
        version: 0,
        revision_count: 0,
        defect_chips: Vec::new(),
        memo: String::new(),
        approved_by: None,
        fallback_selected: false,
        versions: Vec::new(),
        last_revision: None,
    };
    match n {
        3 => {
            cut.version = 1;
            cut.file = Some("generated/W03_v1.mp4".into());
            cut.versions.push(WorkflowCutVersion {
                version: 1,
                file: cut.file.clone(),
                thumbnail: cut.thumbnail.clone(),
                kind: "initial".into(),
                defect_chips: vec![],
                memo: String::new(),
            });
        }
        4 => {
            cut.version = 2;
            cut.revision_count = 1;
            cut.approved_by = Some("human".into());
            cut.file = Some("generated/W04_v2.mp4".into());
            cut.versions.push(WorkflowCutVersion {
                version: 1,
                file: Some("generated/W04_v1.mp4".into()),
                thumbnail: cut.thumbnail.clone(),
                kind: "initial".into(),
                defect_chips: vec![],
                memo: String::new(),
            });
            cut.versions.push(WorkflowCutVersion {
                version: 2,
                file: cut.file.clone(),
                thumbnail: cut.thumbnail.clone(),
                kind: "revision".into(),
                defect_chips: vec!["framing_margin".into()],
                memo: "여백 보정".into(),
            });
        }
        5 => {
            cut.version = 1;
            cut.revision_count = 1;
            cut.file = Some("generated/W05_v1.mp4".into());
            cut.defect_chips = vec!["face_off".into(), "motion_excess".into()];
            cut.memo = "얼굴 중앙 유지, 움직임 완화".into();
            cut.last_revision = Some(RevisionRequest {
                defect_chips: cut.defect_chips.clone(),
                memo: cut.memo.clone(),
            });
            cut.versions.push(WorkflowCutVersion {
                version: 1,
                file: cut.file.clone(),
                thumbnail: cut.thumbnail.clone(),
                kind: "initial".into(),
                defect_chips: vec![],
                memo: String::new(),
            });
        }
        6 => {
            cut.version = 3;
            cut.revision_count = 3;
            cut.approved_by = Some("human".into());
            cut.fallback_selected = true;
            cut.file = Some("stills/W06_fallback.jpg".into());
            cut.thumbnail = Some("stills/W06_fallback.jpg".into());
            for v in 1..=3 {
                cut.versions.push(WorkflowCutVersion {
                    version: v,
                    file: Some(format!("generated/W06_v{v}.mp4")),
                    thumbnail: Some(make_thumbnail(&slot_id, 288)),
                    kind: if v == 1 { "initial" } else { "revision" }.into(),
                    defect_chips: if v == 2 {
                        vec!["stiff_expression".into()]
                    } else if v == 3 {
                        vec!["hand_costume_error".into()]
                    } else {
                        vec![]
                    },
                    memo: if v == 2 {
                        "표정".into()
                    } else if v == 3 {
                        "손".into()
                    } else {
                        String::new()
                    },
                });
            }
        }
        _ => {}
    }
    cut
}

pub fn seed_synthetic_workflow(state: &WorkflowState) -> WorkflowState {
    let cuts: Vec<WorkflowCut> = (1..=6).map(synthetic_cut).collect();
    let mut queue = Vec::new();
    for cut in &cuts {
        if cut.state == "generating" {
            queue.push(WorkflowQueueItem {
                id: format!("q_{}_v{}", cut.slot_id, cut.version + 1),
                slot_id: cut.slot_id.clone(),
                version: cut.version + 1,
                kind: "initial".into(),
                defect_chips: vec![],
                memo: String::new(),
            });
        } else if cut.state == "regenerating" {
            queue.push(WorkflowQueueItem {
                id: format!(
                    "q_{}_v{}_r{}",
                    cut.slot_id,
                    cut.version + 1,
                    cut.revision_count
                ),
                slot_id: cut.slot_id.clone(),
                version: cut.version + 1,
                kind: "revision".into(),
                defect_chips: cut.defect_chips.clone(),
                memo: cut.memo.clone(),
            });
        }
    }
    let mut out = state.clone();
    out.stage = "slate".into();
    out.cuts = cuts;
    out.queue = queue;
    out.finalize = WorkflowFinalize::default();
    out.deliver = WorkflowDeliver::default();
    out
}

fn cut_from_value(v: &Value, index: usize) -> Result<WorkflowCut, WorkflowError> {
    let slot = opt_str(v, "slotId", "slot_id")
        .or_else(|| opt_str(v, "cutId", "cut_id"))
        .unwrap_or_else(|| format!("W{:02}", index + 1));
    let slot_id = slot.trim().to_string();
    if slot_id.is_empty() {
        return Err(err("WORKFLOW_SLOT_INVALID", "slotId required", "$.cut.slotId"));
    }
    let state = opt_str(v, "state", "state").unwrap_or_else(|| "unborn".into());
    if !CUT_STATES.contains(&state.as_str()) {
        return Err(err(
            "WORKFLOW_STATE_INVALID",
            format!("unknown cut state: {state}"),
            "$.cut.state",
        ));
    }
    let duration = v
        .get("durationFrames")
        .or_else(|| v.get("duration_frames"))
        .and_then(|x| x.as_i64())
        .unwrap_or(45);
    if duration <= 0 {
        return Err(err(
            "WORKFLOW_SLOT_INVALID",
            "durationFrames must be > 0",
            "$.cut.durationFrames",
        ));
    }
    let beat = v
        .get("beatIndex")
        .or_else(|| v.get("beat_index"))
        .and_then(|x| x.as_i64())
        .unwrap_or((index * 4) as i64);
    if beat < 0 {
        return Err(err(
            "WORKFLOW_SLOT_INVALID",
            "beatIndex must be >= 0",
            "$.cut.beatIndex",
        ));
    }
    let defect_chips = normalize_defects(
        v.get("defectChips").or_else(|| v.get("defect_chips")),
        "$.cut.defectChips",
    )?;
    let fallback_still = opt_str(v, "fallbackStill", "fallback_still")
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("stills/{slot_id}_fallback.jpg"));
    let file = opt_str(v, "file", "file").filter(|s| !s.trim().is_empty());
    let thumbnail = opt_str(v, "thumbnail", "thumbnail").filter(|s| !s.trim().is_empty());
    Ok(WorkflowCut {
        cut_id: slot_id.clone(),
        title: opt_str(v, "title", "title")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| format!("컷 {slot_id}")),
        state,
        beat_index: beat,
        duration_frames: duration,
        file,
        thumbnail,
        fallback_still,
        version: 0,
        revision_count: 0,
        defect_chips,
        memo: opt_str(v, "memo", "memo").unwrap_or_default(),
        approved_by: opt_str(v, "approvedBy", "approved_by").filter(|s| s == "human"),
        fallback_selected: v
            .get("fallbackSelected")
            .or_else(|| v.get("fallback_selected"))
            .and_then(|x| x.as_bool())
            .unwrap_or(false),
        versions: Vec::new(),
        last_revision: None,
        slot_id,
    })
}

fn remove_queue_for(mut queue: Vec<WorkflowQueueItem>, slot_id: &str) -> Vec<WorkflowQueueItem> {
    queue.retain(|q| q.slot_id != slot_id);
    queue
}

pub fn apply_action(state: &WorkflowState, action: &Value) -> Result<WorkflowState, WorkflowError> {
    let name = action
        .get("action")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| err("WORKFLOW_ACTION_INVALID", "action required", "$.action"))?;
    let actor = opt_str(action, "actor", "actor").unwrap_or_else(|| "human".into());
    match name.as_str() {
        "set_stage" => {
            let stage = action
                .get("stage")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !STAGES.contains(&stage) {
                return Err(err(
                    "WORKFLOW_STAGE_INVALID",
                    format!("unknown stage: {stage}"),
                    "$.stage",
                ));
            }
            let mut out = state.clone();
            out.stage = stage.to_string();
            Ok(out)
        }
        "seed_synthetic" => Ok(seed_synthetic_workflow(state)),
        "add_cut" => {
            let cut_value = action.get("cut").unwrap_or(action);
            let cut = cut_from_value(cut_value, state.cuts.len())?;
            if state.cuts.iter().any(|c| c.slot_id == cut.slot_id) {
                return Err(err(
                    "WORKFLOW_SLOT_DUPLICATE",
                    format!("duplicate slotId: {}", cut.slot_id),
                    "$.slotId",
                ));
            }
            let mut out = state.clone();
            out.cuts.push(cut);
            Ok(out)
        }
        "request_generation" => {
            let slot_id = req_slot(action)?;
            let idx = cut_index(state, &slot_id)?;
            if state.cuts[idx].state != "unborn" {
                return Err(err(
                    "WORKFLOW_TRANSITION_INVALID",
                    format!("{} -> generating", state.cuts[idx].state),
                    format!("$.cuts[{idx}].state"),
                ));
            }
            let mut out = state.clone();
            out.cuts[idx].state = "generating".into();
            out.cuts[idx].approved_by = None;
            out.cuts[idx].fallback_selected = false;
            out.queue = remove_queue_for(out.queue, &slot_id);
            out.queue.push(WorkflowQueueItem {
                id: format!("q_{slot_id}_v{}", out.cuts[idx].version + 1),
                slot_id,
                version: out.cuts[idx].version + 1,
                kind: "initial".into(),
                defect_chips: vec![],
                memo: String::new(),
            });
            Ok(out)
        }
        "complete_generation" => {
            let slot_id = req_slot(action)?;
            let idx = cut_index(state, &slot_id)?;
            let cut = state.cuts[idx].clone();
            if cut.state != "generating" && cut.state != "regenerating" {
                return Err(err(
                    "WORKFLOW_TRANSITION_INVALID",
                    format!("{} -> review_pending", cut.state),
                    format!("$.cuts[{idx}].state"),
                ));
            }
            let was_revision = cut.state == "regenerating";
            let next_version = cut.version + 1;
            let file = opt_str(action, "file", "file")
                .filter(|s| !s.trim().is_empty())
                .or(cut.file.clone())
                .unwrap_or_else(|| format!("generated/{slot_id}_v{next_version}.mp4"));
            let thumbnail = opt_str(action, "thumbnail", "thumbnail")
                .filter(|s| !s.trim().is_empty())
                .or(cut.thumbnail.clone());
            let fallback_still = opt_str(action, "fallbackStill", "fallback_still")
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(cut.fallback_still.clone());
            let duration = action
                .get("durationFrames")
                .or_else(|| action.get("duration_frames"))
                .and_then(|v| v.as_i64())
                .filter(|v| *v > 0)
                .unwrap_or(cut.duration_frames);
            let beat = action
                .get("beatIndex")
                .or_else(|| action.get("beat_index"))
                .and_then(|v| v.as_i64())
                .filter(|v| *v >= 0)
                .unwrap_or(cut.beat_index);
            let (defect_chips, memo) = if was_revision {
                cut.last_revision
                    .as_ref()
                    .map(|r| (r.defect_chips.clone(), r.memo.clone()))
                    .unwrap_or_else(|| (cut.defect_chips.clone(), cut.memo.clone()))
            } else {
                (Vec::new(), String::new())
            };
            let mut out = state.clone();
            let next = &mut out.cuts[idx];
            next.state = "review_pending".into();
            next.file = Some(file.clone());
            next.thumbnail = thumbnail.clone();
            next.fallback_still = fallback_still;
            next.duration_frames = duration;
            next.beat_index = beat;
            next.version = next_version;
            next.defect_chips = defect_chips.clone();
            next.memo = memo.clone();
            next.approved_by = None;
            next.fallback_selected = false;
            next.versions.push(WorkflowCutVersion {
                version: next_version,
                file: Some(file),
                thumbnail,
                kind: if was_revision { "revision" } else { "initial" }.into(),
                defect_chips,
                memo,
            });
            out.queue = remove_queue_for(out.queue, &slot_id);
            Ok(out)
        }
        "request_revision" => {
            let slot_id = req_slot(action)?;
            let idx = cut_index(state, &slot_id)?;
            let cut = state.cuts[idx].clone();
            if cut.state != "review_pending" {
                return Err(err(
                    "WORKFLOW_TRANSITION_INVALID",
                    format!("{} -> regenerating", cut.state),
                    format!("$.cuts[{idx}].state"),
                ));
            }
            if cut.revision_count >= state.max_regenerations {
                return Err(err(
                    "WORKFLOW_REGENERATION_LIMIT_REACHED",
                    format!("revision limit {} reached", state.max_regenerations),
                    format!("$.cuts[{idx}].revisionCount"),
                ));
            }
            let defects = normalize_defects(
                action
                    .get("defects")
                    .or_else(|| action.get("defectChips"))
                    .or_else(|| action.get("defect_chips")),
                "$.defects",
            )?;
            let memo = opt_str(action, "memo", "memo").unwrap_or_default().trim().to_string();
            if defects.is_empty() && memo.is_empty() {
                return Err(err(
                    "WORKFLOW_REVISION_EMPTY",
                    "defect chip or memo required",
                    "$.defects",
                ));
            }
            let next_count = cut.revision_count + 1;
            let mut out = state.clone();
            let next = &mut out.cuts[idx];
            next.state = "regenerating".into();
            next.revision_count = next_count;
            next.defect_chips = defects.clone();
            next.memo = memo.clone();
            next.last_revision = Some(RevisionRequest {
                defect_chips: defects.clone(),
                memo: memo.clone(),
            });
            next.approved_by = None;
            next.fallback_selected = false;
            out.queue = remove_queue_for(out.queue, &slot_id);
            out.queue.push(WorkflowQueueItem {
                id: format!("q_{slot_id}_v{}_r{next_count}", cut.version + 1),
                slot_id,
                version: cut.version + 1,
                kind: "revision".into(),
                defect_chips: defects,
                memo,
            });
            Ok(out)
        }
        "approve_cut" => {
            if actor != "human" {
                return Err(err(
                    "WORKFLOW_HUMAN_APPROVAL_REQUIRED",
                    "human approval required",
                    "$.actor",
                ));
            }
            let slot_id = req_slot(action)?;
            let idx = cut_index(state, &slot_id)?;
            if state.cuts[idx].state != "review_pending" {
                return Err(err(
                    "WORKFLOW_TRANSITION_INVALID",
                    format!("{} -> approved", state.cuts[idx].state),
                    format!("$.cuts[{idx}].state"),
                ));
            }
            let mut out = state.clone();
            out.cuts[idx].state = "approved".into();
            out.cuts[idx].approved_by = Some("human".into());
            out.cuts[idx].fallback_selected = false;
            out.queue = remove_queue_for(out.queue, &slot_id);
            Ok(out)
        }
        "choose_fallback" => {
            if actor != "human" {
                return Err(err(
                    "WORKFLOW_HUMAN_APPROVAL_REQUIRED",
                    "human fallback approval required",
                    "$.actor",
                ));
            }
            let slot_id = req_slot(action)?;
            let idx = cut_index(state, &slot_id)?;
            let cut = state.cuts[idx].clone();
            if cut.state != "review_pending" && cut.state != "regenerating" {
                return Err(err(
                    "WORKFLOW_TRANSITION_INVALID",
                    format!("{} -> fallback", cut.state),
                    format!("$.cuts[{idx}].state"),
                ));
            }
            if cut.revision_count < state.max_regenerations {
                return Err(err(
                    "WORKFLOW_FALLBACK_NOT_EXHAUSTED",
                    format!(
                        "revision limit not exhausted ({}/{})",
                        cut.revision_count, state.max_regenerations
                    ),
                    format!("$.cuts[{idx}].revisionCount"),
                ));
            }
            let fallback_still = opt_str(action, "fallbackStill", "fallback_still")
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(cut.fallback_still.clone());
            let mut out = state.clone();
            let next = &mut out.cuts[idx];
            next.state = "fallback".into();
            next.file = Some(fallback_still.clone());
            next.thumbnail = Some(fallback_still.clone());
            next.fallback_still = fallback_still;
            next.approved_by = Some("human".into());
            next.fallback_selected = true;
            out.queue = remove_queue_for(out.queue, &slot_id);
            Ok(out)
        }
        "place" => {
            if let Some(slot_id) = opt_str(action, "slotId", "slot_id") {
                let idx = cut_index(state, &slot_id)?;
                if !is_cut_passed(&state.cuts[idx]) {
                    return Err(err(
                        "WORKFLOW_CUT_NOT_APPROVED",
                        format!("unapproved cut cannot be inserted: {slot_id}"),
                        format!("$.cuts[{idx}].state"),
                    ));
                }
            }
            Ok(state.clone())
        }
        "finalize" => {
            if actor != "human" {
                return Err(err(
                    "WORKFLOW_HUMAN_FINALIZE_REQUIRED",
                    "human finalize required",
                    "$.actor",
                ));
            }
            if state.cuts.is_empty() {
                return Err(err("WORKFLOW_NO_CUTS", "no cuts to finalize", "$.cuts"));
            }
            let unverified: Vec<&str> = state
                .cuts
                .iter()
                .filter(|c| !is_cut_passed(c))
                .map(|c| c.slot_id.as_str())
                .collect();
            if !unverified.is_empty() {
                return Err(err(
                    "WORKFLOW_UNVERIFIED_CUTS",
                    format!("unverified cuts: {}", unverified.join(",")),
                    "$.cuts",
                ));
            }
            if !state.queue.is_empty() {
                return Err(err(
                    "WORKFLOW_QUEUE_NOT_EMPTY",
                    "generation queue not empty",
                    "$.queue",
                ));
            }
            let mut out = state.clone();
            out.finalize = WorkflowFinalize {
                done: true,
                by: Some("human".into()),
            };
            out.stage = "deliver".into();
            Ok(out)
        }
        "deliver" => {
            if actor != "human" {
                return Err(err(
                    "WORKFLOW_HUMAN_DELIVERY_REQUIRED",
                    "human delivery required",
                    "$.actor",
                ));
            }
            if !state.finalize.done || state.finalize.by.as_deref() != Some("human") {
                return Err(err(
                    "WORKFLOW_FINALIZE_REQUIRED",
                    "human finalize required before delivery",
                    "$.finalize",
                ));
            }
            let unverified: Vec<&str> = state
                .cuts
                .iter()
                .filter(|c| !is_cut_passed(c))
                .map(|c| c.slot_id.as_str())
                .collect();
            if !unverified.is_empty() {
                return Err(err(
                    "WORKFLOW_UNVERIFIED_CUTS",
                    format!("unverified cuts block delivery: {}", unverified.join(",")),
                    "$.cuts",
                ));
            }
            let mut out = state.clone();
            out.stage = "deliver".into();
            let manifest = action
                .get("manifest")
                .cloned()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| build_handoff_manifest(state, None));
            out.deliver = WorkflowDeliver {
                done: true,
                by: Some("human".into()),
                manifest: Some(manifest),
            };
            Ok(out)
        }
        other => Err(err(
            "WORKFLOW_ACTION_INVALID",
            format!("unknown action: {other}"),
            "$.action",
        )),
    }
}

/// W2 wedding integration: build a fresh workflow state from wedding slot cuts.
pub fn workflow_from_cuts(cuts: &[Value], project_id: Option<&str>) -> WorkflowState {
    let mut state = WorkflowState::default();
    if let Some(pid) = project_id {
        state.project_id = Some(pid.to_string());
    }
    let mut out = Vec::new();
    for (i, c) in cuts.iter().enumerate() {
        if let Ok(cut) = cut_from_value(c, i) {
            out.push(cut);
        }
    }
    state.cuts = out;
    state.queue = Vec::new();
    state
}

/// W2 wedding integration: update existing workflow cuts from wedding slots without
/// resetting review state, versions or gates. Missing slots are appended as unborn.
pub fn sync_workflow_cuts(state: &WorkflowState, cuts: &[Value]) -> WorkflowState {
    let mut out = state.clone();
    for (i, c) in cuts.iter().enumerate() {
        let Some(slot_id) = c.get("slotId").and_then(|v| v.as_str()) else {
            continue;
        };
        if let Some(existing) = out.cuts.iter_mut().find(|x| x.slot_id == slot_id) {
            if let Some(title) = c.get("title").and_then(|v| v.as_str()) {
                existing.title = title.to_string();
            }
            if let Some(beat) = c.get("beatIndex").and_then(|v| v.as_i64()) {
                existing.beat_index = beat;
            }
            if let Some(dur) = c.get("durationFrames").and_then(|v| v.as_i64()).filter(|v| *v > 0) {
                existing.duration_frames = dur;
            }
            if let Some(file) = c.get("file").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                existing.file = Some(file.to_string());
            }
            if let Some(thumb) = c.get("thumbnail").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                existing.thumbnail = Some(thumb.to_string());
            }
            if let Some(fb) = c.get("fallbackStill").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                existing.fallback_still = fb.to_string();
            }
        } else if let Ok(cut) = cut_from_value(c, i) {
            out.cuts.push(cut);
        }
    }
    out
}

pub fn build_timeline_slots(state: &WorkflowState) -> Vec<Value> {
    let mut cursor = 0i64;
    let mut out = Vec::new();
    for cut in &state.cuts {
        let passed = is_cut_passed(cut);
        let start = cursor;
        let end = cursor + cut.duration_frames;
        cursor = end;
        out.push(json!({
            "slotId": cut.slot_id,
            "cutId": cut.cut_id,
            "title": cut.title,
            "state": cut.state,
            "approved": passed,
            "placed": passed,
            "hatch": !passed,
            "thumbnail": if passed { cut.thumbnail.clone() } else { None },
            "file": if passed { cut.file.clone() } else { None },
            "fallbackStill": cut.fallback_still,
            "beatIndex": cut.beat_index,
            "durationFrames": cut.duration_frames,
            "startFrame": start,
            "endFrame": end,
            "version": cut.version,
            "revisionCount": cut.revision_count,
            "canRegenerate": can_regenerate(cut, state.max_regenerations),
            "fallbackBar": fallback_bar_visible(cut, state.max_regenerations),
        }));
    }
    out
}

pub fn build_handoff_manifest(state: &WorkflowState, generated_at: Option<&str>) -> Value {
    let fps = state.settings.fps.max(1);
    let slots = build_timeline_slots(state);
    let mut cuts = Vec::new();
    for cut in &state.cuts {
        let slot = slots
            .iter()
            .find(|s| s.get("slotId").and_then(|v| v.as_str()) == Some(cut.slot_id.as_str()));
        let seconds = ((cut.duration_frames as f64 / fps as f64) * 1000.0).round() / 1000.0;
        cuts.push(json!({
            "cutId": cut.cut_id,
            "slotId": cut.slot_id,
            "title": cut.title,
            "file": cut.file.clone().unwrap_or_else(|| cut.fallback_still.clone()),
            "beatIndex": cut.beat_index,
            "durationFrames": cut.duration_frames,
            "length": { "frames": cut.duration_frames, "seconds": seconds },
            "reviewStatus": cut.state,
            "approved": is_cut_passed(cut),
            "fallbackStill": cut.fallback_still,
            "safeZone": state.settings.safe_zone,
            "loudness": state.settings.loudness,
            "blackLeader": state.settings.black_leader,
            "moodLut": state.settings.mood_lut,
            "version": cut.version,
            "revisionCount": cut.revision_count,
            "timeline": slot.map(|s| json!({
                "startFrame": s.get("startFrame"),
                "endFrame": s.get("endFrame"),
                "hatch": s.get("hatch"),
                "placed": s.get("placed"),
            })),
        }));
    }
    let approved_slot_ids: Vec<&str> = slots
        .iter()
        .filter(|s| s.get("approved").and_then(|v| v.as_bool()) == Some(true))
        .filter_map(|s| s.get("slotId").and_then(|v| v.as_str()))
        .collect();
    let hatch_slot_ids: Vec<&str> = slots
        .iter()
        .filter(|s| s.get("hatch").and_then(|v| v.as_bool()) == Some(true))
        .filter_map(|s| s.get("slotId").and_then(|v| v.as_str()))
        .collect();
    json!({
        "schema": WORKFLOW_SCHEMA,
        "kind": WORKFLOW_KIND,
        "version": WORKFLOW_VERSION,
        "fcpCompatible": true,
        "projectId": state.project_id,
        "stage": state.stage,
        "fps": fps,
        "generatedAt": generated_at,
        "settings": state.settings,
        "cuts": cuts,
        "timeline": slots,
        "approvedSlotIds": approved_slot_ids,
        "hatchSlotIds": hatch_slot_ids,
        "finalize": state.finalize,
        "deliver": { "done": state.deliver.done, "by": state.deliver.by },
    })
}

pub fn workflow_counts(state: &WorkflowState) -> Value {
    let mut by_state = serde_json::Map::new();
    for s in CUT_STATES {
        by_state.insert(s.to_string(), json!(0));
    }
    for cut in &state.cuts {
        if let Some(v) = by_state.get_mut(&cut.state) {
            let n = v.as_u64().unwrap_or(0) + 1;
            *v = json!(n);
        }
    }
    let approved = state
        .cuts
        .iter()
        .filter(|c| is_cut_passed(c))
        .count();
    json!({
        "total": state.cuts.len(),
        "byState": by_state,
        "approved": approved,
        "pendingReview": state.cuts.iter().filter(|c| c.state == "review_pending").count(),
        "queued": state.queue.len(),
        "hatch": state.cuts.len() - approved,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn seeded() -> WorkflowState {
        seed_synthetic_workflow(&WorkflowState::default())
    }

    #[test]
    fn synthetic_seed_has_all_six_states_and_hatch_slots() {
        let state = seeded();
        let counts = workflow_counts(&state);
        assert_eq!(counts["total"], 6);
        for s in CUT_STATES {
            assert_eq!(counts["byState"][s], 1, "state {s}");
        }
        assert_eq!(counts["approved"], 2);
        assert_eq!(counts["hatch"], 4);
        let slots = build_timeline_slots(&state);
        assert_eq!(slots.len(), 6);
        for slot in &slots {
            if slot["approved"].as_bool().unwrap() {
                assert_eq!(slot["hatch"], false);
            } else {
                assert_eq!(slot["hatch"], true);
                assert!(slot["thumbnail"].is_null());
            }
        }
    }

    #[test]
    fn revision_loop_reinjects_same_slot_and_limits_at_three() {
        let mut state = WorkflowState::default();
        state = apply_action(
            &state,
            &json!({"action":"add_cut","cut":{"slotId":"W01","title":"컷","beatIndex":0,"durationFrames":30}}),
        )
        .unwrap();
        state = apply_action(&state, &json!({"action":"request_generation","slotId":"W01"})).unwrap();
        assert_eq!(state.cuts[0].state, "generating");
        assert_eq!(state.queue.len(), 1);
        state = apply_action(
            &state,
            &json!({"action":"complete_generation","slotId":"W01","file":"g/v1.mp4"}),
        )
        .unwrap();
        assert_eq!(state.cuts[0].state, "review_pending");
        assert_eq!(state.cuts[0].version, 1);
        for n in 1..=3 {
            state = apply_action(
                &state,
                &json!({"action":"request_revision","slotId":"W01","defects":["face_off"],"memo":format!("memo {n}")}),
            )
            .unwrap();
            assert_eq!(state.cuts[0].state, "regenerating");
            assert_eq!(state.cuts[0].revision_count, n);
            assert_eq!(state.queue.len(), 1);
            assert_eq!(state.queue[0].slot_id, "W01");
            assert_eq!(state.queue[0].kind, "revision");
            state = apply_action(
                &state,
                &json!({"action":"complete_generation","slotId":"W01"}),
            )
            .unwrap();
            assert_eq!(state.cuts[0].state, "review_pending");
            assert_eq!(state.cuts[0].version, 1 + n);
            assert_eq!(state.cuts[0].slot_id, "W01");
            assert_eq!(state.cuts[0].versions.len() as u32, 1 + n);
        }
        let limit = apply_action(
            &state,
            &json!({"action":"request_revision","slotId":"W01","memo":"4th"}),
        )
        .unwrap_err();
        assert_eq!(limit.code, "WORKFLOW_REGENERATION_LIMIT_REACHED");
        assert!(fallback_bar_visible(&state.cuts[0], state.max_regenerations));
        let fallback = apply_action(
            &state,
            &json!({"action":"choose_fallback","slotId":"W01","actor":"human"}),
        )
        .unwrap();
        assert_eq!(fallback.cuts[0].state, "fallback");
        assert_eq!(fallback.cuts[0].approved_by.as_deref(), Some("human"));
        assert_eq!(fallback.queue.len(), 0);
    }

    #[test]
    fn human_gates_and_auto_delivery_are_blocked() {
        let state = seeded();
        let err = apply_action(
            &state,
            &json!({"action":"approve_cut","slotId":"W03","actor":"ai"}),
        )
        .unwrap_err();
        assert_eq!(err.code, "WORKFLOW_HUMAN_APPROVAL_REQUIRED");
        let err = apply_action(
            &state,
            &json!({"action":"finalize","actor":"ai"}),
        )
        .unwrap_err();
        assert_eq!(err.code, "WORKFLOW_HUMAN_FINALIZE_REQUIRED");
        let err = apply_action(
            &state,
            &json!({"action":"place","slotId":"W01"}),
        )
        .unwrap_err();
        assert_eq!(err.code, "WORKFLOW_CUT_NOT_APPROVED");

        let mut all = WorkflowState::default();
        all.cuts = vec![synthetic_cut(4)];
        all.queue.clear();
        let err = apply_action(&all, &json!({"action":"deliver","actor":"human"})).unwrap_err();
        assert_eq!(err.code, "WORKFLOW_FINALIZE_REQUIRED");
        let fin = apply_action(&all, &json!({"action":"finalize","actor":"human"})).unwrap();
        assert_eq!(fin.finalize.done, true);
        let err = apply_action(&fin, &json!({"action":"deliver","actor":"ai"})).unwrap_err();
        assert_eq!(err.code, "WORKFLOW_HUMAN_DELIVERY_REQUIRED");
        let delivered = apply_action(&fin, &json!({"action":"deliver","actor":"human"})).unwrap();
        assert_eq!(delivered.deliver.done, true);
        assert_eq!(delivered.deliver.by.as_deref(), Some("human"));
        assert!(delivered.deliver.manifest.is_some());
    }

    #[test]
    fn handoff_manifest_contains_fcp_fields_and_pending_settings() {
        let state = seeded();
        let manifest = build_handoff_manifest(&state, Some("2026-12-25T00:00:00Z"));
        assert_eq!(manifest["schema"], WORKFLOW_SCHEMA);
        assert_eq!(manifest["cuts"].as_array().unwrap().len(), 6);
        let cut = &manifest["cuts"][0];
        for key in [
            "cutId",
            "file",
            "beatIndex",
            "length",
            "reviewStatus",
            "fallbackStill",
            "safeZone",
            "loudness",
            "blackLeader",
        ] {
            assert!(cut.get(key).is_some(), "missing {key}");
        }
        assert_eq!(cut["safeZone"]["pendingApproval"], true);
        assert_eq!(cut["loudness"]["source"], PENDING_VISUAL_APPROVAL);
        assert_eq!(manifest["approvedSlotIds"], json!(["W04", "W06"]));
        assert_eq!(manifest["hatchSlotIds"], json!(["W01", "W02", "W03", "W05"]));
    }

    #[test]
    fn sidecar_roundtrip_persists_state() {
        let dir = std::env::temp_dir().join(format!(
            "montacut-workflow-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let state = seeded();
        state.save_atomic(Some(&dir)).unwrap();
        let loaded = WorkflowState::load_from_store_dir(Some(&dir));
        assert_eq!(loaded.stage, "slate");
        assert_eq!(loaded.cuts.len(), 6);
        assert_eq!(loaded.cuts[5].state, "fallback");
        let _ = fs::remove_dir_all(&dir);
    }
}
