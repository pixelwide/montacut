//! Stage 2: Offline A/B hypothesis rules + `IntentPlannerPlugin` trait.
//!
//! Structural guarantee: `Stage1Summary`, `AbstractHypothesisPlan`, and `PlannedSlotIntent`
//! contain NO frame numbers, timestamps, seconds, samples, `RationalTime`, or `TimeRange` fields.

use montacut_ir::lint::lint_ruleset;
use montacut_ir::model::{AssetRole, EditIntent, MontageRuleset, SequenceKind};
use montacut_ir::time::Fraction;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

use crate::stage1::Stage1Context;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RulesetDiagnostic {
    pub rule_id: String,
    pub path: String,
    pub message: String,
}

/// Abstract, timestamp-free summary of Stage 1 exposed to planner plugins.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stage1Summary {
    pub sequence_kind: SequenceKind,
    pub target_track_count: usize,
    pub allowed_range_count: usize,
    pub section_labels: Vec<String>,
    pub available_roles: BTreeMap<AssetRole, usize>,
    pub available_sub_roles: BTreeMap<String, usize>,
    pub beat_count: usize,
    pub vocal_anchor_count: usize,
    pub has_verified_beats: bool,
}

impl Stage1Summary {
    pub fn from_stage1(ctx: &Stage1Context, intent: &EditIntent) -> Self {
        let mut available_roles: BTreeMap<AssetRole, usize> = BTreeMap::new();
        let mut available_sub_roles: BTreeMap<String, usize> = BTreeMap::new();
        for seg in &ctx.eligible_segments {
            *available_roles.entry(seg.role).or_insert(0) += 1;
            if let Some(sr) = &seg.sub_role {
                if let Some(cnt) = available_sub_roles.get_mut(sr.as_str()) {
                    *cnt += 1;
                } else {
                    available_sub_roles.insert(sr.clone(), 1);
                }
            }
        }
        let mut section_labels: BTreeSet<String> = BTreeSet::new();
        for sec in &ctx.prepared_project.timeline.markers.song_sections {
            section_labels.insert(sec.label.clone());
        }
        let has_verified_beats = ctx
            .prepared_project
            .timeline
            .markers
            .beats
            .iter()
            .any(|b| b.human_verified);

        Self {
            sequence_kind: ctx.prepared_project.timeline.sequence.kind,
            target_track_count: intent.target_tracks.len(),
            allowed_range_count: intent.allowed_ranges.len(),
            section_labels: section_labels.into_iter().collect(),
            available_roles,
            available_sub_roles,
            beat_count: ctx.prepared_project.timeline.markers.beats.len(),
            vocal_anchor_count: ctx
                .prepared_project
                .timeline
                .markers
                .vocal_sync_anchors
                .len(),
            has_verified_beats,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlignmentPolicy {
    OnDownbeat,
    OnChoreoCue,
    OnPartBoundary,
    AfterLyricEnd,
    OnPauseBoundary,
    AnyBeat,
}

impl AlignmentPolicy {
    pub fn from_str_rule(s: &str) -> Self {
        let low = s.to_ascii_lowercase();
        if low.contains("choreo") || low.contains("cue") {
            Self::OnChoreoCue
        } else if low.contains("part") {
            Self::OnPartBoundary
        } else if low.contains("lyric") || low.contains("vocal") {
            Self::AfterLyricEnd
        } else if low.contains("pause") {
            Self::OnPauseBoundary
        } else if low.contains("downbeat") {
            Self::OnDownbeat
        } else {
            Self::AnyBeat
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HypothesisPriorityMode {
    VocalAnchorPriority,
    BeatDynamicEnergy,
    ReactionSnappy,
    ReactionHold,
}

/// Abstract slot intent: intentionally contains NO frame numbers, timestamps, or durations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlannedSlotIntent {
    pub slot_id: String,
    pub section_role: String,
    pub target_role: AssetRole,
    pub preferred_sub_role: Option<String>,
    pub relative_weight: Fraction,
    pub preferred_alignment: AlignmentPolicy,
    pub max_cuts_hint: u32,
    pub prefer_fresh_asset: bool,
}

/// Abstract hypothesis plan: structurally prohibited from containing raw timestamps/frames.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AbstractHypothesisPlan {
    pub hypothesis_id: String,
    pub label: String,
    pub preset_id: String,
    pub priority_mode: HypothesisPriorityMode,
    pub slots: Vec<PlannedSlotIntent>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlannerError {
    pub message: String,
}

impl std::fmt::Display for PlannerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for PlannerError {}

/// Optional planner plugin trait.
/// Because `Stage1Summary` and `AbstractHypothesisPlan` carry zero timestamps or frame indices,
/// plugins are structurally prevented from generating raw cut times.
pub trait IntentPlannerPlugin {
    fn plan_hypotheses(
        &self,
        intent: &EditIntent,
        ruleset: &MontageRuleset,
        summary: &Stage1Summary,
    ) -> Result<Vec<AbstractHypothesisPlan>, PlannerError>;
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum Stage2Outcome {
    Planned {
        summary: Stage1Summary,
        plans: Vec<AbstractHypothesisPlan>,
        planner_fallback_used: bool,
    },
    LintFailed {
        diagnostics: Vec<RulesetDiagnostic>,
    },
}

/// Validates `MontageRuleset` via IR `lint_ruleset` (10 portability rules) plus structural completeness.
pub fn validate_ruleset_gate(ruleset: &MontageRuleset) -> Vec<RulesetDiagnostic> {
    let mut diags: Vec<RulesetDiagnostic> = lint_ruleset(ruleset)
        .into_iter()
        .map(|v| RulesetDiagnostic {
            rule_id: v.rule.id().to_string(),
            path: v.path,
            message: format!("portability lint violation: {}", v.rule.id()),
        })
        .collect();

    if ruleset.forbidden_conditions.is_empty() {
        diags.push(RulesetDiagnostic {
            rule_id: "RULESET-EMPTY-FORBIDDEN".into(),
            path: "/forbidden_conditions".into(),
            message: "forbidden_conditions must not be empty".into(),
        });
    }
    if ruleset.section_role_rules.is_empty() {
        diags.push(RulesetDiagnostic {
            rule_id: "RULESET-EMPTY-ROLE-RULES".into(),
            path: "/section_role_rules".into(),
            message: "section_role_rules must not be empty".into(),
        });
    }
    if ruleset.hypothesis_presets.is_empty() {
        diags.push(RulesetDiagnostic {
            rule_id: "RULESET-EMPTY-PRESETS".into(),
            path: "/hypothesis_presets".into(),
            message: "hypothesis_presets must not be empty".into(),
        });
    }
    for rule in &ruleset.section_role_rules {
        if rule.relative_length.den == 0 || rule.relative_length.num <= 0 {
            diags.push(RulesetDiagnostic {
                rule_id: "RULESET-INVALID-RELATIVE-LENGTH".into(),
                path: format!("/section_role_rules/{}/relative_length", rule.rule_id),
                message: "relative_length must be positive with non-zero denominator".into(),
            });
        }
    }
    diags.sort_by(|a, b| a.rule_id.cmp(&b.rule_id).then_with(|| a.path.cmp(&b.path)));
    diags
}

/// Built-in 100% offline deterministic rule planner.
pub struct OfflineRulePlanner;

impl OfflineRulePlanner {
    pub fn build_default_plans(
        _intent: &EditIntent,
        ruleset: &MontageRuleset,
        summary: &Stage1Summary,
    ) -> Vec<AbstractHypothesisPlan> {
        let rules_by_id: BTreeMap<&str, &montacut_ir::model::SectionRoleRule> = ruleset
            .section_role_rules
            .iter()
            .map(|r| (r.rule_id.as_str(), r))
            .collect();

        let fallback_rules: Vec<&montacut_ir::model::SectionRoleRule> =
            ruleset.section_role_rules.iter().collect();

        let pick_rules_for_preset = |preset_idx: usize| -> Vec<&montacut_ir::model::SectionRoleRule> {
            if let Some(preset) = ruleset.hypothesis_presets.get(preset_idx) {
                let mut picked: Vec<&montacut_ir::model::SectionRoleRule> = preset
                    .rule_ids
                    .iter()
                    .filter_map(|id| rules_by_id.get(id.as_str()).copied())
                    .collect();
                if picked.is_empty() {
                    picked = fallback_rules.clone();
                }
                picked
            } else {
                fallback_rules.clone()
            }
        };

        let is_shorts = summary.sequence_kind == SequenceKind::Shorts;
        let mode_a = if is_shorts {
            HypothesisPriorityMode::ReactionSnappy
        } else {
            HypothesisPriorityMode::VocalAnchorPriority
        };
        let mode_b = if is_shorts {
            HypothesisPriorityMode::ReactionHold
        } else {
            HypothesisPriorityMode::BeatDynamicEnergy
        };

        let preset_a_id = ruleset
            .hypothesis_presets
            .first()
            .map(|p| p.preset_id.clone())
            .unwrap_or_else(|| "preset_a".into());
        let preset_a_label = ruleset
            .hypothesis_presets
            .first()
            .map(|p| format!("A: {}", p.label))
            .unwrap_or_else(|| "A: 보컬·안정 컷 우선".into());

        let preset_b_id = ruleset
            .hypothesis_presets
            .get(1)
            .map(|p| p.preset_id.clone())
            .unwrap_or_else(|| format!("{preset_a_id}_contrast_b"));
        let preset_b_label = ruleset
            .hypothesis_presets
            .get(1)
            .map(|p| format!("B: {}", p.label))
            .unwrap_or_else(|| {
                if is_shorts {
                    "B: 리액션 홀드 대비".into()
                } else {
                    "B: 비트·역동 분할 대비".into()
                }
            });

        let rules_a = pick_rules_for_preset(0);
        let rules_b = if ruleset.hypothesis_presets.len() >= 2 {
            pick_rules_for_preset(1)
        } else {
            fallback_rules.clone()
        };

        let build_slots = |rules: &[&montacut_ir::model::SectionRoleRule],
                           hyp: &str,
                           max_cuts_base: u32,
                           override_align: Option<AlignmentPolicy>|
         -> Vec<PlannedSlotIntent> {
            rules
                .iter()
                .enumerate()
                .map(|(idx, r)| PlannedSlotIntent {
                    slot_id: format!("slot_{hyp}_{idx:02}"),
                    section_role: r.section_role.clone(),
                    target_role: r.clip_role,
                    preferred_sub_role: if r.style.is_empty() {
                        None
                    } else {
                        Some(r.style.clone())
                    },
                    relative_weight: r.relative_length,
                    preferred_alignment: override_align
                        .unwrap_or_else(|| AlignmentPolicy::from_str_rule(&r.alignment)),
                    max_cuts_hint: max_cuts_base,
                    prefer_fresh_asset: true,
                })
                .collect()
        };

        vec![
            AbstractHypothesisPlan {
                hypothesis_id: "A".into(),
                label: preset_a_label,
                preset_id: preset_a_id,
                priority_mode: mode_a,
                slots: build_slots(&rules_a, "A", if is_shorts { 2 } else { 2 }, None),
            },
            AbstractHypothesisPlan {
                hypothesis_id: "B".into(),
                label: preset_b_label,
                preset_id: preset_b_id,
                priority_mode: mode_b,
                slots: build_slots(
                    &rules_b,
                    "B",
                    if is_shorts { 1 } else { 4 },
                    Some(if is_shorts {
                        AlignmentPolicy::OnPauseBoundary
                    } else {
                        AlignmentPolicy::OnChoreoCue
                    }),
                ),
            },
        ]
    }
}

impl IntentPlannerPlugin for OfflineRulePlanner {
    fn plan_hypotheses(
        &self,
        intent: &EditIntent,
        ruleset: &MontageRuleset,
        summary: &Stage1Summary,
    ) -> Result<Vec<AbstractHypothesisPlan>, PlannerError> {
        Ok(Self::build_default_plans(intent, ruleset, summary))
    }
}

fn plugin_plans_valid(plans: &[AbstractHypothesisPlan]) -> bool {
    if plans.len() < 2 {
        return false;
    }
    for p in plans {
        if p.slots.is_empty() {
            return false;
        }
        for s in &p.slots {
            if s.relative_weight.den == 0 || s.relative_weight.num <= 0 || s.max_cuts_hint == 0 {
                return false;
            }
        }
    }
    true
}

/// Runs Stage 2: ruleset portability lint gate + A/B offline planning (or plugin with deterministic fallback).
pub fn plan_stage2(
    ctx: &Stage1Context,
    intent: &EditIntent,
    ruleset: &MontageRuleset,
    plugin: Option<&dyn IntentPlannerPlugin>,
) -> Stage2Outcome {
    let diagnostics = validate_ruleset_gate(ruleset);
    if !diagnostics.is_empty() {
        return Stage2Outcome::LintFailed { diagnostics };
    }

    let summary = Stage1Summary::from_stage1(ctx, intent);
    let mut planner_fallback_used = false;
    let plans = match plugin {
        Some(p) => match p.plan_hypotheses(intent, ruleset, &summary) {
            Ok(custom) if plugin_plans_valid(&custom) => custom,
            _ => {
                planner_fallback_used = true;
                OfflineRulePlanner::build_default_plans(intent, ruleset, &summary)
            }
        },
        None => OfflineRulePlanner::build_default_plans(intent, ruleset, &summary),
    };

    Stage2Outcome::Planned {
        summary,
        plans,
        planner_fallback_used,
    }
}
