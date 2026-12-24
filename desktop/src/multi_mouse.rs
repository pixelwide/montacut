//! 다중 마우스 편집 효과 API 옵션/계획 메타데이터.
//!
//! 레시피 요청의 `multi_mouse` 옵션을 정규화하고, 실제 적용된 편집 결과
//! (`applied` 문자열·새 클립 ID·명령 대상)를 커서 동작 목록으로 변환한다.
//! 프론트엔드는 이 목록을 실제 클립 위치에 매핑해 동시에 움직이는 커서로
//! 재생하고, 작업 완료 시점에 맞춰 효과를 끝낸다.

use montacut_core::command::ManualCommand;
use montacut_ir::model::Project;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DEFAULT_SPEED: f64 = 1.0;
pub const DEFAULT_CURSOR_COUNT: u32 = 4;
pub const MIN_SPEED: f64 = 0.25;
pub const MAX_SPEED: f64 = 4.0;
pub const MIN_CURSORS: u32 = 1;
pub const MAX_CURSORS: u32 = 6;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MultiMouseAction {
    pub id: String,
    pub kind: String,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clip_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub clip_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(default)]
    pub at_ms: u32,
    #[serde(default)]
    pub duration_ms: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct MultiMousePlan {
    pub enabled: bool,
    pub speed: f64,
    pub cursor_count: u32,
    pub show_trail: bool,
    pub actions: Vec<MultiMouseAction>,
}

#[derive(Debug, Clone, Copy)]
pub struct MultiMouseOptions {
    pub enabled: bool,
    pub speed: f64,
    pub cursor_count: u32,
    pub show_trail: bool,
}

impl Default for MultiMouseOptions {
    fn default() -> Self {
        Self {
            enabled: true,
            speed: DEFAULT_SPEED,
            cursor_count: DEFAULT_CURSOR_COUNT,
            show_trail: true,
        }
    }
}

fn clamp_speed(value: f64) -> f64 {
    if !value.is_finite() {
        return DEFAULT_SPEED;
    }
    let clamped = value.clamp(MIN_SPEED, MAX_SPEED);
    (clamped * 100.0).round() / 100.0
}

fn clamp_cursors(value: f64) -> u32 {
    if !value.is_finite() {
        return DEFAULT_CURSOR_COUNT;
    }
    value.round().clamp(MIN_CURSORS as f64, MAX_CURSORS as f64) as u32
}

fn value_bool(value: &Value, key: &str, fallback: bool) -> bool {
    value.get(key).and_then(Value::as_bool).unwrap_or(fallback)
}

fn value_number(value: &Value, keys: &[&str]) -> Option<f64> {
    for key in keys {
        if let Some(n) = value.get(*key).and_then(Value::as_f64) {
            return Some(n);
        }
    }
    None
}

/// `multi_mouse: true|false|{ enabled, speed, cursor_count, ... }` 정규화.
pub fn parse_options(raw: &Value) -> MultiMouseOptions {
    match raw {
        Value::Bool(enabled) => MultiMouseOptions {
            enabled: *enabled,
            ..Default::default()
        },
        Value::Object(_) => {
            let speed = value_number(raw, &["speed"])
                .map(clamp_speed)
                .unwrap_or(DEFAULT_SPEED);
            let cursor_count = value_number(raw, &["cursor_count", "cursorCount", "cursors"])
                .map(clamp_cursors)
                .unwrap_or(DEFAULT_CURSOR_COUNT);
            MultiMouseOptions {
                enabled: value_bool(raw, "enabled", true),
                speed,
                cursor_count,
                show_trail: value_bool(raw, "show_trail", value_bool(raw, "showTrail", true)),
            }
        }
        _ => MultiMouseOptions::default(),
    }
}

fn finalize_action(mut action: MultiMouseAction, index: usize, duration_ms: u32) -> MultiMouseAction {
    if action.id.is_empty() {
        action.id = format!("mm-{}-{}", index + 1, action.kind);
    }
    if action.duration_ms == 0 {
        action.duration_ms = duration_ms;
    }
    action
}

pub fn build_plan(raw: Option<&Value>, actions: Vec<MultiMouseAction>) -> Option<MultiMousePlan> {
    let value = raw?;
    let opts = parse_options(value);
    let duration_ms = ((320.0 / opts.speed).round() as u32).max(1);
    let actions = if opts.enabled {
        actions
            .into_iter()
            .enumerate()
            .map(|(i, a)| finalize_action(a, i, duration_ms))
            .collect()
    } else {
        Vec::new()
    };
    Some(MultiMousePlan {
        enabled: opts.enabled,
        speed: opts.speed,
        cursor_count: opts.cursor_count,
        show_trail: opts.show_trail,
        actions,
    })
}

fn act(kind: &str, label: &str, clip_id: Option<String>) -> MultiMouseAction {
    let clip_ids = clip_id.iter().cloned().collect::<Vec<_>>();
    let scope = if clip_id.is_some() { "clip" } else { "all" };
    MultiMouseAction {
        id: String::new(),
        kind: kind.into(),
        label: label.into(),
        clip_id,
        clip_ids,
        scope: Some(scope.into()),
        at_ms: 0,
        duration_ms: 0,
    }
}

fn all_clip_ids(project: &Project) -> Vec<String> {
    project
        .timeline
        .clips
        .iter()
        .map(|c| c.clip_id.clone())
        .collect()
}

fn actions_for_targets(
    kind: &str,
    label: &str,
    targets: &[String],
    project: &Project,
) -> Vec<MultiMouseAction> {
    let ids = if targets.is_empty() {
        all_clip_ids(project)
    } else {
        targets.to_vec()
    };
    if ids.is_empty() {
        return vec![act(kind, label, None)];
    }
    let multi = ids.len() > 1;
    ids.into_iter()
        .map(|id| {
            let mut a = act(kind, label, Some(id));
            if multi {
                a.scope = Some("multi".into());
            }
            a
        })
        .collect()
}

/// effects 계열 ManualCommand를 실제 클립 대상 커서 동작으로 변환한다.
pub fn actions_from_manual_command(cmd: &ManualCommand, project: &Project) -> Vec<MultiMouseAction> {
    match cmd {
        ManualCommand::SetClipEffects { clip_id, .. }
        | ManualCommand::AddClipEffect { clip_id, .. }
        | ManualCommand::RemoveClipEffect { clip_id, .. }
        | ManualCommand::MoveClipEffect { clip_id, .. }
        | ManualCommand::SetClipEffectEnabled { clip_id, .. }
        | ManualCommand::SetClipEffectParams { clip_id, .. } => {
            vec![act("effect", "효과 적용", Some(clip_id.clone()))]
        }
        ManualCommand::ApplyClipEffects {
            target_clip_ids, ..
        } => actions_for_targets("effect", "효과 적용", target_clip_ids, project),
        ManualCommand::PasteClipEffects {
            target_clip_ids, ..
        } => actions_for_targets("effect", "효과 붙여넣기", target_clip_ids, project),
        ManualCommand::RemoveEffectFromClips { clip_ids, .. } => {
            actions_for_targets("effect", "효과 제거", clip_ids, project)
        }
        ManualCommand::ClearClipEffects { clip_ids } => {
            actions_for_targets("effect", "효과 비우기", clip_ids, project)
        }
        _ => Vec::new(),
    }
}

/// `applied` 문자열(및 새 클립 ID)을 실제 편집 동작 목록으로 변환한다.
pub fn actions_from_applied(
    applied: &[String],
    new_clip_ids: &[String],
) -> Vec<MultiMouseAction> {
    let mut out = Vec::new();
    let mut push = |kind: &str, label: &str, clip_id: Option<String>| {
        out.push(act(kind, label, clip_id));
    };
    for entry in applied {
        if let Some(rest) = entry.strip_prefix("split:") {
            let clip = rest.split('@').next().unwrap_or("").to_string();
            push("cut", "자르기", (!clip.is_empty()).then_some(clip));
        } else if let Some(rest) = entry.strip_prefix("delete:") {
            let clip = rest.split(':').next().unwrap_or("").to_string();
            push("delete", "클립 삭제", (!clip.is_empty()).then_some(clip));
        } else if let Some(rest) = entry.strip_prefix("paste:") {
            let clip = rest.split('@').next().unwrap_or("").to_string();
            push("select", "클립 붙여넣기", (!clip.is_empty()).then_some(clip));
        } else if let Some(clip) = entry.strip_prefix("move:") {
            push("move", "클립 이동", (!clip.is_empty()).then_some(clip.to_string()));
        } else if let Some(clip) = entry.strip_prefix("duplicate:") {
            push("duplicate", "클립 복제", (!clip.is_empty()).then_some(clip.to_string()));
        } else if let Some(rest) = entry.strip_prefix("speed:") {
            let clip = rest.split('=').next().unwrap_or("").to_string();
            push("effect", "속도 적용", (!clip.is_empty()).then_some(clip));
        } else if let Some(rest) = entry.strip_prefix("volume:") {
            let clip = rest.split('=').next().unwrap_or("").to_string();
            push("audio", "볼륨 적용", (!clip.is_empty()).then_some(clip));
        } else if let Some(rest) = entry.strip_prefix("opacity:") {
            let clip = rest.split('=').next().unwrap_or("").to_string();
            push("effect", "투명도 적용", (!clip.is_empty()).then_some(clip));
        } else if let Some(rest) = entry.strip_prefix("effect:") {
            let clip = rest.split(':').next().unwrap_or("").to_string();
            push("effect", "효과 적용", (!clip.is_empty()).then_some(clip));
        } else if let Some(rest) = entry.strip_prefix("toggle:") {
            let clip = rest.split(':').next().unwrap_or("").to_string();
            push("effect", "클립 활성/비활성", (!clip.is_empty()).then_some(clip));
        } else if let Some(clip) = entry.strip_prefix("detach:") {
            push("audio", "오디오 분리", (!clip.is_empty()).then_some(clip.to_string()));
        } else if let Some(clip) = entry.strip_prefix("reattach:") {
            push("audio", "오디오 연결", (!clip.is_empty()).then_some(clip.to_string()));
        } else if entry.starts_with("solo:") || entry.starts_with("mute:") {
            push("audio", "트랙 제어", None);
        } else if entry.starts_with("apply_markers:") {
            push("effect", "비트 마커 배치", None);
        } else if entry.starts_with("apply_cuts:") {
            if new_clip_ids.is_empty() {
                push("cut", "비트 컷 적용", None);
            } else {
                for id in new_clip_ids {
                    push("cut", "비트 컷 적용", Some(id.clone()));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_bool_and_object_options_with_clamps() {
        assert_eq!(parse_options(&json!(true)).enabled, true);
        assert_eq!(parse_options(&json!(false)).enabled, false);
        let parsed = parse_options(&json!({
            "enabled": true,
            "speed": 9,
            "cursor_count": 99,
            "show_trail": false
        }));
        assert!(parsed.enabled);
        assert_eq!(parsed.speed, 4.0);
        assert_eq!(parsed.cursor_count, 6);
        assert!(!parsed.show_trail);
        let aliases = parse_options(&json!({ "cursorCount": 0, "speed": 0.01 }));
        assert_eq!(aliases.cursor_count, 1);
        assert_eq!(aliases.speed, 0.25);
    }

    #[test]
    fn builds_plan_with_actions_and_respects_disabled() {
        let actions = actions_from_applied(
            &[
                "move:c1".into(),
                "move:c2".into(),
                "effect:c1:필름".into(),
                "speed:c1=2".into(),
                "apply_markers:added=10:removed=0".into(),
                "apply_cuts:splits=2".into(),
                "plan:cuts=2".into(),
            ],
            &["c1__r30".into(), "c2__r60".into()],
        );
        assert!(actions.iter().any(|a| a.kind == "move" && a.clip_id.as_deref() == Some("c1")));
        assert!(actions.iter().any(|a| a.kind == "effect" && a.label == "효과 적용"));
        assert!(actions.iter().any(|a| a.kind == "audio" || a.label == "속도 적용"));
        assert_eq!(
            actions
                .iter()
                .filter(|a| a.label == "비트 컷 적용")
                .count(),
            2
        );
        let plan = build_plan(Some(&json!({ "enabled": true, "speed": 2 })), actions.clone()).unwrap();
        assert!(plan.enabled);
        assert_eq!(plan.speed, 2.0);
        assert_eq!(plan.actions.len(), actions.len());
        assert!(plan.actions.iter().all(|a| !a.id.is_empty() && a.duration_ms > 0));
        let off = build_plan(Some(&json!({ "enabled": false })), actions).unwrap();
        assert!(!off.enabled);
        assert!(off.actions.is_empty());
        assert!(build_plan(None, Vec::new()).is_none());
    }
}
