//! Common editing commands, key/pointer normalization, and command outcomes.

use crate::impact::{ImpactPlan, ceil_to_frame, floor_to_frame, frames_t, to_frame};
use montacut_ir::canon::CanonError;
use montacut_ir::framemap::FrameMapError;
use montacut_ir::model::{
    AssetRole, Beat, ConflictCode, ConflictDiagnostic, DiagnosticDetail, DiagnosticEnvelope,
    DiffReport, EffectApplyMode, EffectKind, EffectLayer, Id, LockEntry, MediaAsset, Project,
    RevisionRecord, SpeedRamp, Subtitle, TextClipStyle, Track, Transform, Transition, UserMarker,
};
use std::collections::BTreeMap;
use montacut_ir::time::{Fps, RationalTime, Speed, TimeError, TimeRange};
use serde::{Deserialize, Serialize};
use std::fmt;

/// Errors returned by internal core operations (distinct from user-facing `CommandOutcome::Rejected`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreError {
    Time(TimeError),
    Canon(CanonError),
    FrameMap(FrameMapError),
    UnknownReference(String),
    InvalidOperation(String),
    Serialization(String),
}

impl fmt::Display for CoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CoreError::Time(e) => write!(f, "time error: {e}"),
            CoreError::Canon(e) => write!(f, "canonical json error: {e}"),
            CoreError::FrameMap(e) => write!(f, "frame map error: {e}"),
            CoreError::UnknownReference(r) => write!(f, "unknown reference: {r}"),
            CoreError::InvalidOperation(m) => write!(f, "invalid operation: {m}"),
            CoreError::Serialization(m) => write!(f, "serialization error: {m}"),
        }
    }
}

impl std::error::Error for CoreError {}

impl From<TimeError> for CoreError {
    fn from(e: TimeError) -> Self {
        CoreError::Time(e)
    }
}

impl From<CanonError> for CoreError {
    fn from(e: CanonError) -> Self {
        CoreError::Canon(e)
    }
}

impl From<FrameMapError> for CoreError {
    fn from(e: FrameMapError) -> Self {
        CoreError::FrameMap(e)
    }
}

/// Which edge of a clip is being trimmed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ClipEdge {
    Start,
    End,
}

/// Transport playback direction in the session view state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PlaybackDirection {
    Reverse,
    Stop,
    Forward,
}

/// Snap candidate on the timeline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapTarget {
    pub target_id: Id,
    pub time: RationalTime,
}

/// Transient drag preview state (never hashed or committed to history).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DragPreview {
    pub clip_id: Option<Id>,
    pub target_time: RationalTime,
}

/// Non-hashed session UI / navigation state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionViewState {
    pub playhead: RationalTime,
    pub in_point: Option<RationalTime>,
    pub out_point: Option<RationalTime>,
    /// Explicit timeline track-area range selection (half-open [start, end)).
    /// Mirrors in_point/out_point while dragging; SetRange keeps them atomic.
    #[serde(default)]
    pub range_selection: Option<TimeRange>,
    pub selected_clip_ids: Vec<Id>,
    pub selected_track_id: Option<Id>,
    pub snap_enabled: bool,
    pub snap_tolerance_frames: u32,
    pub playback_direction: PlaybackDirection,
    pub preview_branch_id: Option<Id>,
    pub drag_preview: Option<DragPreview>,
    pub timeline_focus: bool,
    /// 미리보기 전/후 비교 분할. 미리보기 전용이며 project/state 해시에는 반영되지 않는다.
    #[serde(default)]
    pub preview_split: PreviewSplitState,
}

/// 미리보기 비교 분할 방향. `off`는 분할 없음.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PreviewSplitMode {
    #[default]
    Off,
    LeftRight,
    TopBottom,
}

impl PreviewSplitMode {
    pub fn as_str(self) -> &'static str {
        match self {
            PreviewSplitMode::Off => "off",
            PreviewSplitMode::LeftRight => "left_right",
            PreviewSplitMode::TopBottom => "top_bottom",
        }
    }

    pub fn parse(raw: &str) -> PreviewSplitMode {
        match raw.trim().to_ascii_lowercase().as_str() {
            "left_right" | "lr" | "vertical" | "vertical_divider" | "side" | "side_by_side" => {
                PreviewSplitMode::LeftRight
            }
            "top_bottom" | "tb" | "horizontal" | "horizontal_divider" | "stacked" => {
                PreviewSplitMode::TopBottom
            }
            _ => PreviewSplitMode::Off,
        }
    }

    pub fn is_active(self) -> bool {
        !matches!(self, PreviewSplitMode::Off)
    }
}

pub const PREVIEW_SPLIT_RATIO_MIN: f32 = 0.05;
pub const PREVIEW_SPLIT_RATIO_MAX: f32 = 0.95;
pub const PREVIEW_SPLIT_RATIO_DEFAULT: f32 = 0.5;

/// 미리보기 비교 분할 상태 (분할 방향 + 분할선 비율).
fn default_preview_split_ratio() -> f32 {
    PREVIEW_SPLIT_RATIO_DEFAULT
}

fn deserialize_preview_split_ratio<'de, D>(deserializer: D) -> Result<f32, D::Error>
where
    D: serde::Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum RatioValue {
        Number(f64),
        Text(String),
    }
    match RatioValue::deserialize(deserializer)? {
        RatioValue::Number(v) => Ok(v as f32),
        RatioValue::Text(s) => s.parse::<f32>().map_err(serde::de::Error::custom),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PreviewSplitState {
    pub mode: PreviewSplitMode,
    #[serde(
        default = "default_preview_split_ratio",
        deserialize_with = "deserialize_preview_split_ratio"
    )]
    pub ratio: f32,
}

impl Default for PreviewSplitState {
    fn default() -> Self {
        Self {
            mode: PreviewSplitMode::Off,
            ratio: PREVIEW_SPLIT_RATIO_DEFAULT,
        }
    }
}

// `ratio` is an f32, so derive(PartialEq) cannot also derive Eq. SessionViewState keeps
// its Eq bound and PreviewSplitState values are always normalized to finite ratios.
impl Eq for PreviewSplitState {}

impl PreviewSplitState {
    pub fn clamp_ratio(ratio: f32) -> f32 {
        if !ratio.is_finite() {
            return PREVIEW_SPLIT_RATIO_DEFAULT;
        }
        ratio.clamp(PREVIEW_SPLIT_RATIO_MIN, PREVIEW_SPLIT_RATIO_MAX)
    }

    pub fn normalized(mode: PreviewSplitMode, ratio: f32) -> Self {
        Self {
            mode,
            ratio: Self::clamp_ratio(ratio),
        }
    }

    /// 분할이 켜져 있을 때만 픽셀 경계를 돌려준다 (가로 위치 또는 세로 위치).
    pub fn split_pixel(&self, width: u32, height: u32) -> Option<u32> {
        if !self.mode.is_active() {
            return None;
        }
        Some(match self.mode {
            PreviewSplitMode::LeftRight => {
                ((width as f32) * self.ratio).round().clamp(0.0, width as f32) as u32
            }
            PreviewSplitMode::TopBottom => {
                ((height as f32) * self.ratio).round().clamp(0.0, height as f32) as u32
            }
            PreviewSplitMode::Off => 0,
        })
    }
}

impl PreviewSplitState {
    /// 분할 방향만 지정한 새 상태 (비율은 기본값).
    pub fn with_mode(mode: PreviewSplitMode) -> Self {
        Self::normalized(mode, PREVIEW_SPLIT_RATIO_DEFAULT)
    }

    /// 분할선 비율을 UI 값(0..1)으로 조정한 사본. 범위 밖 값은 클램프된다.
    pub fn moved_to(self, ratio: f32) -> Self {
        Self::normalized(self.mode, ratio)
    }

    /// 분할 방향/비율을 함께 지정한 상태.
    pub fn build(mode: PreviewSplitMode, ratio: f32) -> Self {
        Self::normalized(mode, ratio)
    }

    /// 분할 끄기 (비율은 유지).
    pub fn off(self) -> Self {
        Self {
            mode: PreviewSplitMode::Off,
            ratio: self.ratio,
        }
    }

    /// 레시피/CLI 문자열 (`"left_right:0.35"`, `"tb"`, `"off"` 등) 파싱.
    /// 방향 토큰이 없으면 `Off`, 비율이 없으면 기본 비율, 비율이 숫자가 아니면 무시한다.
    pub fn from_recipe(raw: &str) -> Self {
        let mut mode = PreviewSplitMode::Off;
        let mut ratio = PREVIEW_SPLIT_RATIO_DEFAULT;
        for token in raw.split([':', ',', ' ', '/', '=']) {
            let token = token.trim();
            if token.is_empty() {
                continue;
            }
            if let Ok(v) = token.parse::<f32>() {
                ratio = Self::clamp_ratio(v);
                continue;
            }
            let parsed = PreviewSplitMode::parse(token);
            // 알 수 없는 토큰은 무시하되, 명시적 off/none 은 분할 해제로 존중한다.
            if parsed.is_active()
                || token.eq_ignore_ascii_case("off")
                || token.eq_ignore_ascii_case("none")
            {
                mode = parsed;
            }
        }
        Self::normalized(mode, ratio)
    }

    /// 되돌리기 쉬운 레시피 문자열 (`"left_right:0.35"`, `"off"`).
    pub fn to_recipe(self) -> String {
        if self.mode.is_active() {
            format!("{}:{}", self.mode.as_str(), self.ratio)
        } else {
            self.mode.as_str().to_string()
        }
    }
}

impl SessionViewState {
    /// 미리보기 분할 상태 (미리보기 전용, 해시 비반영).
    pub fn preview_split(&self) -> PreviewSplitState {
        self.preview_split
    }

    pub fn preview_split_active(&self) -> bool {
        self.preview_split.mode.is_active()
    }

    pub fn preview_split_recipe(&self) -> String {
        self.preview_split.to_recipe()
    }

    pub fn for_project(p: &Project) -> Self {
        let fps = p.timeline.sequence.fps;
        Self {
            playhead: RationalTime::new(0, fps.num, fps.den),
            in_point: None,
            out_point: None,
            range_selection: None,
            selected_clip_ids: Vec::new(),
            selected_track_id: p.timeline.tracks.first().map(|t| t.track_id.clone()),
            snap_enabled: true,
            snap_tolerance_frames: 4,
            playback_direction: PlaybackDirection::Stop,
            preview_branch_id: None,
            drag_preview: None,
            timeline_focus: true,
            preview_split: PreviewSplitState::default(),
        }
    }
}

/// Transport actions that affect only `SessionViewState`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TransportAction {
    JReverse,
    KStop,
    LForward,
    StepFrames(i64),
    PrevCut,
    NextCut,
}

/// Session-only view/navigation intents (zero impact on project hashes or stacks).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SessionViewIntent {
    SetInPoint(Option<RationalTime>),
    SetOutPoint(Option<RationalTime>),
    /// Atomically selects/clears a timeline range. `None` clears in/out points too.
    SetRange(Option<TimeRange>),
    Transport(TransportAction),
    SelectClips(Vec<Id>),
    SelectTrack(Option<Id>),
    ToggleSnap(bool),
    SetSnapTolerance(u32),
    UpdateDragPreview(DragPreview),
    CancelDraft,
    SelectPreviewBranch(Option<Id>),
    SetTimelineFocus(bool),
    /// 미리보기 전/후 비교 분할 설정 (미리보기 전용 · 해시 영향 없음).
    SetPreviewSplit(PreviewSplitState),
}

/// Keyboard input intents before normalization into `ManualCommand`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum KeyboardIntent {
    SplitAtPlayhead {
        track_id: Id,
        clip_id: Option<Id>,
        left_clip_id: Id,
        right_clip_id: Id,
    },
    NudgeTrimEdge {
        clip_id: Id,
        edge: ClipEdge,
        delta_frames: i64,
        ripple: bool,
    },
    NudgeRoll {
        left_clip_id: Id,
        right_clip_id: Id,
        delta_frames: i64,
    },
    OverwriteRange {
        track_id: Id,
        tl_range: TimeRange,
        asset_id: Id,
        src_range: TimeRange,
        new_clip_id: Id,
        role_hint: Option<AssetRole>,
    },
    InsertRange {
        track_id: Id,
        at_time: RationalTime,
        asset_id: Id,
        src_range: TimeRange,
        new_clip_id: Id,
        role_hint: Option<AssetRole>,
        ripple_override: Option<bool>,
    },
    ReplaceSelectedSameLength {
        target_clip_id: Id,
        new_clip_id: Id,
        new_asset_id: Id,
        new_src_range: TimeRange,
        new_speed: Option<Speed>,
        speed_approved: bool,
        new_audio_muted: Option<bool>,
    },
    DeleteSelected {
        clip_id: Id,
        ripple: bool,
    },
}

/// Pointer input intents before normalization into `ManualCommand`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum PointerIntent {
    RazorClick {
        track_id: Id,
        clip_id: Option<Id>,
        target_time: RationalTime,
        left_clip_id: Id,
        right_clip_id: Id,
        snap_targets: Vec<SnapTarget>,
    },
    DragEdge {
        clip_id: Id,
        edge: ClipEdge,
        target_time: RationalTime,
        ripple: bool,
        snap_targets: Vec<SnapTarget>,
    },
    DragRoll {
        left_clip_id: Id,
        right_clip_id: Id,
        target_time: RationalTime,
        snap_targets: Vec<SnapTarget>,
    },
    /// Clip-body drag move (magnetic snap applied during normalization).
    DragMoveClip {
        clip_id: Id,
        target_time: RationalTime,
        #[serde(default)]
        target_track_id: Option<Id>,
        snap_targets: Vec<SnapTarget>,
    },
    DropAssetOverwrite {
        track_id: Id,
        target_time: RationalTime,
        duration: RationalTime,
        asset_id: Id,
        src_range: TimeRange,
        new_clip_id: Id,
        role_hint: Option<AssetRole>,
        snap_targets: Vec<SnapTarget>,
    },
    DropAssetInsert {
        track_id: Id,
        target_time: RationalTime,
        asset_id: Id,
        src_range: TimeRange,
        new_clip_id: Id,
        role_hint: Option<AssetRole>,
        ripple_override: Option<bool>,
        snap_targets: Vec<SnapTarget>,
    },
    DropAssetReplace {
        target_clip_id: Id,
        new_clip_id: Id,
        new_asset_id: Id,
        new_src_range: TimeRange,
        new_speed: Option<Speed>,
        speed_approved: bool,
        new_audio_muted: Option<bool>,
    },
    ContextDelete {
        clip_id: Id,
        ripple: bool,
    },
}

/// One explicit clip move used by the atomic multi-selection `MoveClips` command.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipMoveSpec {
    pub clip_id: Id,
    pub new_start: RationalTime,
    #[serde(default)]
    pub target_track_id: Option<Id>,
}

/// Canonical manual command executed by the single `Session::execute_manual` pipeline.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ManualCommand {
    InsertClip {
        track_id: Id,
        at_time: RationalTime,
        asset_id: Id,
        src_range: TimeRange,
        new_clip_id: Id,
        role_hint: Option<AssetRole>,
        ripple_override: Option<bool>,
    },
    OverwriteClip {
        track_id: Id,
        tl_range: TimeRange,
        asset_id: Id,
        src_range: TimeRange,
        new_clip_id: Id,
        role_hint: Option<AssetRole>,
    },
    SplitClip {
        clip_id: Id,
        split_time: RationalTime,
        left_clip_id: Id,
        right_clip_id: Id,
    },
    TrimEdge {
        clip_id: Id,
        edge: ClipEdge,
        new_time: RationalTime,
        ripple: bool,
    },
    RollEdit {
        left_clip_id: Id,
        right_clip_id: Id,
        new_boundary_time: RationalTime,
    },
    /// Move a clip body to a new start (and optionally another combined
    /// audio+video track). On a contiguous (gapless) same-track move this
    /// reorders; on a gapped or cross-track move it is a plain move and
    /// overlaps are rejected.
    MoveClip {
        clip_id: Id,
        new_start: RationalTime,
        #[serde(default)]
        target_track_id: Option<Id>,
    },
    /// Moves multiple selected clips together in one atomic revision/undo step.
    MoveClips {
        moves: Vec<ClipMoveSpec>,
    },
    /// Duplicates multiple selected clips together in one atomic revision/undo step.
    DuplicateClips {
        clip_ids: Vec<Id>,
        #[serde(default)]
        offset_frames: Option<i64>,
    },
    ReplaceSameLength {
        target_clip_id: Id,
        new_clip_id: Id,
        new_asset_id: Id,
        new_src_range: TimeRange,
        new_speed: Option<Speed>,
        speed_approved: bool,
        new_audio_muted: Option<bool>,
    },
    /// Replaces only a clip's source asset and src_range, preserving id, timeline
    /// range, transform, transitions, audio link, speed and effects (workflow handoff).
    ReplaceClipAsset {
        clip_id: Id,
        asset_id: Id,
        src_range: TimeRange,
    },
    DeleteClip {
        clip_id: Id,
        ripple: bool,
    },
    /// Deletes a set of already-isolated range clips. Range delete may leave a
    /// gap (non-ripple) or shift later clips (ripple) without the strict
    /// continuous VideoPrimary coverage rejection.
    RangeDelete {
        clip_ids: Vec<Id>,
        ripple: bool,
    },
    SetClipAttachment {
        clip_id: Id,
        transition_in: Option<Transition>,
        transition_out: Option<Transition>,
        l_cut_offset: Option<RationalTime>,
        audio_tail_range: Option<Option<TimeRange>>,
        speed_ramp: Option<Option<SpeedRamp>>,
        audio_muted: Option<bool>,
    },
    UpdateSubtitle {
        subtitle_id: Id,
        new_tl_range: TimeRange,
        new_text: String,
        #[serde(default)]
        new_style: Option<TextClipStyle>,
    },
    SetClipTransform {
        clip_id: Id,
        transform: Transform,
    },
    /// Changes the project sequence canvas (aspect ratio + even pixel size).
    /// Used by the aspect-ratio popup and AI/API recipe; persists with the project.
    SetSequenceFormat {
        width: u32,
        height: u32,
        aspect_ratio: String,
    },
    /// Enables or disables one or more clips (whole clip: video + audio).
    /// `enabled: None` toggles as a batch (all enabled -> disable all, else enable all).
    SetClipEnabled {
        clip_ids: Vec<Id>,
        enabled: Option<bool>,
    },
    SetClipAudioMix {
        clip_id: Id,
        gain_milli_db: i64,
        muted: bool,
        fade_in_frames: u32,
        fade_out_frames: u32,
    },
    /// Replaces one clip's ordered, non-destructive effect stack.
    SetClipEffects {
        clip_id: Id,
        effects: Vec<EffectLayer>,
    },
    /// Appends (or inserts) one effect layer without touching source media.
    AddClipEffect {
        clip_id: Id,
        effect: EffectLayer,
        #[serde(default)]
        index: Option<usize>,
    },
    /// Removes one layer by id; the clip's remaining stack/source stay intact.
    RemoveClipEffect {
        clip_id: Id,
        effect_id: Id,
    },
    /// Reorders one layer within a clip's stack.
    MoveClipEffect {
        clip_id: Id,
        effect_id: Id,
        to_index: usize,
    },
    /// Toggles one layer on/off (bypass) without deleting it.
    SetClipEffectEnabled {
        clip_id: Id,
        effect_id: Id,
        enabled: bool,
    },
    /// Replaces one layer's params (type/order/id preserved).
    SetClipEffectParams {
        clip_id: Id,
        effect_id: Id,
        params: BTreeMap<String, serde_json::Value>,
    },
    /// Copies a source clip's whole stack to selected clips, or to every clip
    /// when `target_clip_ids` is empty. Append gives target clips fresh ids.
    ApplyClipEffects {
        source_clip_id: Id,
        #[serde(default)]
        target_clip_ids: Vec<Id>,
        #[serde(default)]
        mode: EffectApplyMode,
    },
    /// Pastes a copied stack (AI/API clipboard) onto selected/all clips.
    PasteClipEffects {
        #[serde(default)]
        clipboard: Vec<EffectLayer>,
        #[serde(default)]
        target_clip_ids: Vec<Id>,
        #[serde(default)]
        mode: EffectApplyMode,
    },
    /// Removes matching layers from selected/all clips. With no matcher it is
    /// rejected; use ClearClipEffects to clear whole stacks.
    RemoveEffectFromClips {
        #[serde(default)]
        effect_id: Option<Id>,
        #[serde(default)]
        effect_type: Option<String>,
        #[serde(default)]
        kind: Option<EffectKind>,
        #[serde(default)]
        clip_ids: Vec<Id>,
    },
    /// Clears effect stacks from selected clips, or all clips when empty.
    ClearClipEffects {
        #[serde(default)]
        clip_ids: Vec<Id>,
    },
    /// Turns overlap mode on/off. Enabling syncs non-destructive crossfade
    /// fade layers over every overlapping clip pair; disabling keeps the layers
    /// in place but bypasses them so legacy topmost-only output is restored.
    SetOverlapMode {
        enabled: bool,
    },
    /// Applies/refreshes overlap crossfade fade layers from current clip ranges.
    ApplyOverlapTransitions {
        #[serde(default)]
        clip_ids: Vec<Id>,
    },
    /// Removes overlap crossfade layers from selected clips (or all clips).
    ClearOverlapTransitions {
        #[serde(default)]
        clip_ids: Vec<Id>,
    },
    /// Changes a clip's playback speed by preserving source coverage and
    /// recomputing the timeline duration (optionally ripple-shifting later clips).
    SetClipSpeed {
        clip_id: Id,
        speed: Speed,
        ripple: bool,
    },
    AddSubtitle {
        subtitle: Subtitle,
    },
    DeleteSubtitle {
        subtitle_id: Id,
    },
    LockHard {
        lock: LockEntry,
        origin_case: String,
    },
    UnlockHard {
        lock_id: Id,
    },
    SetAiGuard {
        lock: LockEntry,
        origin_case: String,
    },
    PromoteAsset {
        asset_id: Id,
    },
    /// Registers a newly ingested media asset in the project asset pool.
    AddAsset {
        asset: MediaAsset,
    },
    /// Registers a batch of newly ingested media assets in one commit/undo step.
    AddAssets {
        assets: Vec<MediaAsset>,
    },
    VerifyVocalAnchor {
        anchor_id: Id,
    },
    SetTrackMagneticMode {
        track_id: Id,
        enabled: bool,
    },
    /// Adds a combined audio+video track (used by sound alignment overflow tracks).
    AddTrack {
        track: Track,
    },
    SetTrackExportEnabled {
        track_id: Id,
        enabled: bool,
    },
    SetTrackMuted {
        track_id: Id,
        enabled: bool,
    },
    SetTrackSolo {
        track_id: Id,
        enabled: bool,
    },
    /// Splits a video clip's embedded audio onto an audio track as a linked
    /// standalone audio clip and mutes the video clip in one atomic revision.
    DetachAudio {
        clip_ids: Vec<Id>,
        #[serde(default)]
        target_track_id: Option<Id>,
    },
    /// Re-attaches detached audio clip(s) back into their video clip(s) and
    /// removes the standalone audio clip in one atomic revision.
    ReattachAudio {
        clip_ids: Vec<Id>,
    },
    UpsertBeatMarker {
        beat: Beat,
    },
    DeleteBeatMarker {
        beat_id: Id,
    },
    /// Atomically replaces auto-generated beat markers with a freshly analyzed
    /// beat grid (manual/document cues are preserved) and upserts the supplied
    /// beats in one revision/undo step.
    SyncBeatMarkers {
        beats: Vec<Beat>,
        #[serde(default)]
        replace_auto: bool,
    },
    /// Replaces the user-placed timeline marker layer (point/range markers,
    /// stored at `project.marker_layer`) in one atomic revision. These markers
    /// are editor-only and never rendered into export output.
    SetUserMarkers {
        markers: Vec<UserMarker>,
    },
}

/// Reason a command or bundle application paused for human review without mutating state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PendingReason {
    UnconfirmedSyncAnchor,
    UnconfirmedFlashFragment,
}

/// Result of `execute_manual` or `apply_bundles`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum CommandOutcome {
    Committed {
        rev: i64,
        audit_seq: i64,
        impact_plan: ImpactPlan,
        diff_report: DiffReport,
        revision_record: RevisionRecord,
        warnings: Vec<DiagnosticEnvelope>,
    },
    ReviewPending {
        reason: PendingReason,
        impact_plan: ImpactPlan,
        diagnostics: Vec<DiagnosticEnvelope>,
        pending_anchors: Vec<Id>,
        pending_flash_ranges: Vec<TimeRange>,
    },
    Rejected {
        impact_plan: ImpactPlan,
        diagnostics: Vec<DiagnosticEnvelope>,
    },
}

/// Result of `undo` / `redo`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UndoRedoOutcome {
    pub rev: i64,
    pub audit_seq: i64,
    pub restored_target_rev: i64,
    pub active_branch_id: Option<Id>,
    pub state_hash: String,
    pub frame_map_hash: String,
    pub revision_record: RevisionRecord,
}

pub fn empty_detail() -> DiagnosticDetail {
    DiagnosticDetail {
        at_time: None,
        boundary_time: None,
        violated_lock_ids: Vec::new(),
        affected_ranges: Vec::new(),
        asset_id: None,
        anchor_id: None,
        sync_policy: None,
        shortage_frames: None,
        shift_frames: None,
        first_displaced_lock_boundary: None,
        suggested_resolutions: Vec::new(),
    }
}

pub fn make_diagnostic(
    primary_code: ConflictCode,
    secondary_codes: Vec<ConflictCode>,
    signed_drift_frames: Option<i64>,
    detail: DiagnosticDetail,
) -> DiagnosticEnvelope {
    DiagnosticEnvelope {
        diagnostic: ConflictDiagnostic {
            primary_code,
            secondary_codes,
            signed_drift_frames,
        },
        detail,
    }
}

/// Projects a raw pointer rational time onto the sequence integer frame grid once (nearest integer frame).
pub fn project_pointer_to_frame(
    raw_seconds_num: i128,
    raw_seconds_den: i128,
    fps: Fps,
) -> Result<RationalTime, CoreError> {
    if raw_seconds_den == 0 || fps.num == 0 || fps.den == 0 {
        return Err(CoreError::Time(TimeError::ZeroDenominator));
    }
    let num = raw_seconds_num
        .checked_mul(fps.num as i128)
        .ok_or(CoreError::Time(TimeError::Overflow))?;
    let den = raw_seconds_den
        .checked_mul(fps.den as i128)
        .ok_or(CoreError::Time(TimeError::Overflow))?;
    let (num, den) = if den < 0 { (-num, -den) } else { (num, den) };
    let frame = if num >= 0 {
        (num + den / 2) / den
    } else {
        (num - den / 2) / den
    };
    let frame_i64 = i64::try_from(frame).map_err(|_| CoreError::Time(TimeError::Overflow))?;
    Ok(RationalTime::new(frame_i64, fps.num, fps.den))
}

/// Projects `target_time` onto the sequence frame grid once and snaps to the closest `SnapTarget`
/// within `tolerance_frames`. Ties break by earliest frame, then lexicographically smallest `target_id`.
pub fn snap_pointer_time(
    target_time: &RationalTime,
    fps: Fps,
    snap_enabled: bool,
    tolerance_frames: u32,
    snap_targets: &[SnapTarget],
) -> Result<RationalTime, CoreError> {
    let sec = target_time.seconds()?;
    let projected = project_pointer_to_frame(sec.n, sec.d, fps)?;
    if !snap_enabled || snap_targets.is_empty() {
        return Ok(projected);
    }
    let target_frame = projected.frame_index(fps.num, fps.den)?;
    let mut best: Option<(i64, i64, &str, RationalTime)> = None;
    for st in snap_targets {
        let st_frame = match st.time.frame_index(fps.num, fps.den) {
            Ok(f) => f,
            Err(_) => {
                let s = st.time.seconds()?;
                project_pointer_to_frame(s.n, s.d, fps)?.frame_index(fps.num, fps.den)?
            }
        };
        let dist = (st_frame - target_frame).abs();
        if dist <= tolerance_frames as i64 {
            let cand = (
                dist,
                st_frame,
                st.target_id.as_str(),
                RationalTime::new(st_frame, fps.num, fps.den),
            );
            let replace = match best {
                None => true,
                Some(b) => (cand.0, cand.1, cand.2) < (b.0, b.1, b.2),
            };
            if replace {
                best = Some(cand);
            }
        }
    }
    Ok(best.map(|b| b.3).unwrap_or(projected))
}

fn diag_unknown_ref(at_time: Option<RationalTime>, msg: &str) -> DiagnosticEnvelope {
    let mut detail = empty_detail();
    detail.at_time = at_time;
    detail.suggested_resolutions = vec![msg.to_string()];
    make_diagnostic(ConflictCode::GapOrDuration, vec![], None, detail)
}

/// Normalizes a keyboard intent + session view context into the canonical `ManualCommand`.
pub fn normalize_keyboard(
    project: &Project,
    view: &SessionViewState,
    intent: KeyboardIntent,
) -> Result<ManualCommand, DiagnosticEnvelope> {
    let fps = project.timeline.sequence.fps;
    match intent {
        KeyboardIntent::SplitAtPlayhead {
            track_id,
            clip_id,
            left_clip_id,
            right_clip_id,
        } => {
            let split_time = view.playhead;
            let resolved_clip_id = match clip_id {
                Some(id) => id,
                None => project
                    .timeline
                    .clips
                    .iter()
                    .find(|c| {
                        c.track_id == track_id
                            && c.tl_range.start.cmp_time(&split_time)
                                == Ok(std::cmp::Ordering::Less)
                            && split_time.cmp_time(&c.tl_range.end) == Ok(std::cmp::Ordering::Less)
                    })
                    .map(|c| c.clip_id.clone())
                    .ok_or_else(|| diag_unknown_ref(Some(split_time), "NO_CLIP_AT_PLAYHEAD"))?,
            };
            Ok(ManualCommand::SplitClip {
                clip_id: resolved_clip_id,
                split_time,
                left_clip_id,
                right_clip_id,
            })
        }
        KeyboardIntent::NudgeTrimEdge {
            clip_id,
            edge,
            delta_frames,
            ripple,
        } => {
            let clip = project
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == clip_id)
                .ok_or_else(|| diag_unknown_ref(None, "UNKNOWN_CLIP"))?;
            let base_time = match edge {
                ClipEdge::Start => clip.tl_range.start,
                ClipEdge::End => clip.tl_range.end,
            };
            let delta = RationalTime::new(delta_frames, fps.num, fps.den);
            let new_time = base_time
                .add(&delta)
                .map_err(|_| diag_unknown_ref(Some(base_time), "TIME_OVERFLOW"))?;
            Ok(ManualCommand::TrimEdge {
                clip_id,
                edge,
                new_time,
                ripple,
            })
        }
        KeyboardIntent::NudgeRoll {
            left_clip_id,
            right_clip_id,
            delta_frames,
        } => {
            let left = project
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == left_clip_id)
                .ok_or_else(|| diag_unknown_ref(None, "UNKNOWN_LEFT_CLIP"))?;
            let delta = RationalTime::new(delta_frames, fps.num, fps.den);
            let new_boundary_time = left
                .tl_range
                .end
                .add(&delta)
                .map_err(|_| diag_unknown_ref(Some(left.tl_range.end), "TIME_OVERFLOW"))?;
            Ok(ManualCommand::RollEdit {
                left_clip_id,
                right_clip_id,
                new_boundary_time,
            })
        }
        KeyboardIntent::OverwriteRange {
            track_id,
            tl_range,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
        } => Ok(ManualCommand::OverwriteClip {
            track_id,
            tl_range,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
        }),
        KeyboardIntent::InsertRange {
            track_id,
            at_time,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
            ripple_override,
        } => Ok(ManualCommand::InsertClip {
            track_id,
            at_time,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
            ripple_override,
        }),
        KeyboardIntent::ReplaceSelectedSameLength {
            target_clip_id,
            new_clip_id,
            new_asset_id,
            new_src_range,
            new_speed,
            speed_approved,
            new_audio_muted,
        } => Ok(ManualCommand::ReplaceSameLength {
            target_clip_id,
            new_clip_id,
            new_asset_id,
            new_src_range,
            new_speed,
            speed_approved,
            new_audio_muted,
        }),
        KeyboardIntent::DeleteSelected { clip_id, ripple } => {
            Ok(ManualCommand::DeleteClip { clip_id, ripple })
        }
    }
}

/// Normalizes a pointer intent + session view context into the exact same canonical `ManualCommand`.
pub fn normalize_pointer(
    project: &Project,
    view: &SessionViewState,
    intent: PointerIntent,
) -> Result<ManualCommand, DiagnosticEnvelope> {
    let fps = project.timeline.sequence.fps;
    match intent {
        PointerIntent::RazorClick {
            track_id,
            clip_id,
            target_time,
            left_clip_id,
            right_clip_id,
            snap_targets,
        } => {
            let mut split_time = snap_pointer_time(
                &target_time,
                fps,
                view.snap_enabled,
                view.snap_tolerance_frames,
                &snap_targets,
            )
            .map_err(|_| diag_unknown_ref(Some(target_time), "INVALID_TIME"))?;
            let resolved_clip_id = match clip_id {
                Some(id) => id,
                None => project
                    .timeline
                    .clips
                    .iter()
                    .find(|c| {
                        c.track_id == track_id
                            && c.tl_range.start.cmp_time(&split_time)
                                == Ok(std::cmp::Ordering::Less)
                            && split_time.cmp_time(&c.tl_range.end) == Ok(std::cmp::Ordering::Less)
                    })
                    .map(|c| c.clip_id.clone())
                    .ok_or_else(|| diag_unknown_ref(Some(split_time), "NO_CLIP_AT_POINTER"))?,
            };
            // A razor click near a clip edge must not snap onto the boundary
            // itself; keep the normalized split frame strictly inside the clip.
            if let Some(clip) = project
                .timeline
                .clips
                .iter()
                .find(|c| c.clip_id == resolved_clip_id)
            {
                let start_f = floor_to_frame(&clip.tl_range.start, fps)
                    .map_err(|_| diag_unknown_ref(Some(split_time), "INVALID_TIME"))?;
                let end_f = ceil_to_frame(&clip.tl_range.end, fps)
                    .map_err(|_| diag_unknown_ref(Some(split_time), "INVALID_TIME"))?;
                let split_f = to_frame(&split_time, fps)
                    .map_err(|_| diag_unknown_ref(Some(split_time), "INVALID_TIME"))?;
                if end_f - start_f >= 2 && (split_f <= start_f || split_f >= end_f) {
                    let clamped = if split_f <= start_f { start_f + 1 } else { end_f - 1 };
                    split_time = frames_t(clamped, fps);
                }
            }
            Ok(ManualCommand::SplitClip {
                clip_id: resolved_clip_id,
                split_time,
                left_clip_id,
                right_clip_id,
            })
        }
        PointerIntent::DragEdge {
            clip_id,
            edge,
            target_time,
            ripple,
            snap_targets,
        } => {
            let new_time = snap_pointer_time(
                &target_time,
                fps,
                view.snap_enabled,
                view.snap_tolerance_frames,
                &snap_targets,
            )
            .map_err(|_| diag_unknown_ref(Some(target_time), "INVALID_TIME"))?;
            Ok(ManualCommand::TrimEdge {
                clip_id,
                edge,
                new_time,
                ripple,
            })
        }
        PointerIntent::DragRoll {
            left_clip_id,
            right_clip_id,
            target_time,
            snap_targets,
        } => {
            let new_boundary_time = snap_pointer_time(
                &target_time,
                fps,
                view.snap_enabled,
                view.snap_tolerance_frames,
                &snap_targets,
            )
            .map_err(|_| diag_unknown_ref(Some(target_time), "INVALID_TIME"))?;
            Ok(ManualCommand::RollEdit {
                left_clip_id,
                right_clip_id,
                new_boundary_time,
            })
        }
        PointerIntent::DragMoveClip {
            clip_id,
            target_time,
            target_track_id,
            snap_targets,
        } => {
            let filtered_targets: Vec<SnapTarget> = snap_targets
                .into_iter()
                .filter(|t| {
                    t.target_id != format!("{clip_id}:start")
                        && t.target_id != format!("{clip_id}:end")
                })
                .collect();
            let new_start = snap_pointer_time(
                &target_time,
                fps,
                view.snap_enabled,
                view.snap_tolerance_frames,
                &filtered_targets,
            )
            .map_err(|_| diag_unknown_ref(Some(target_time), "INVALID_TIME"))?;
            Ok(ManualCommand::MoveClip {
                clip_id,
                new_start,
                target_track_id,
            })
        }
        PointerIntent::DropAssetOverwrite {
            track_id,
            target_time,
            duration,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
            snap_targets,
        } => {
            let start = snap_pointer_time(
                &target_time,
                fps,
                view.snap_enabled,
                view.snap_tolerance_frames,
                &snap_targets,
            )
            .map_err(|_| diag_unknown_ref(Some(target_time), "INVALID_TIME"))?;
            let end = start
                .add(&duration)
                .map_err(|_| diag_unknown_ref(Some(start), "TIME_OVERFLOW"))?;
            Ok(ManualCommand::OverwriteClip {
                track_id,
                tl_range: TimeRange { start, end },
                asset_id,
                src_range,
                new_clip_id,
                role_hint,
            })
        }
        PointerIntent::DropAssetInsert {
            track_id,
            target_time,
            asset_id,
            src_range,
            new_clip_id,
            role_hint,
            ripple_override,
            snap_targets,
        } => {
            let at_time = snap_pointer_time(
                &target_time,
                fps,
                view.snap_enabled,
                view.snap_tolerance_frames,
                &snap_targets,
            )
            .map_err(|_| diag_unknown_ref(Some(target_time), "INVALID_TIME"))?;
            Ok(ManualCommand::InsertClip {
                track_id,
                at_time,
                asset_id,
                src_range,
                new_clip_id,
                role_hint,
                ripple_override,
            })
        }
        PointerIntent::DropAssetReplace {
            target_clip_id,
            new_clip_id,
            new_asset_id,
            new_src_range,
            new_speed,
            speed_approved,
            new_audio_muted,
        } => Ok(ManualCommand::ReplaceSameLength {
            target_clip_id,
            new_clip_id,
            new_asset_id,
            new_src_range,
            new_speed,
            speed_approved,
            new_audio_muted,
        }),
        PointerIntent::ContextDelete { clip_id, ripple } => {
            Ok(ManualCommand::DeleteClip { clip_id, ripple })
        }
    }
}
