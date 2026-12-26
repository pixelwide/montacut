//! IR 0.2.1 data model. Every struct rejects unknown keys. An absent optional
//! key reads as `null`; writing always emits every key (see docs in
//! `fixtures/synthetic/README.md`, "스키마 0.2.1").

use crate::time::{Fps, Fraction, OriginBinding, RationalTime, Speed, TimeRange};
use crate::wire;
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;

pub const SCHEMA_VERSION: &str = "montacut-ir/0.2.1";

pub type Id = String;

// ---------------------------------------------------------------- enums

macro_rules! string_enum {
    ($(#[$m:meta])* $name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$m])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
        pub enum $name { $(#[serde(rename = $text)] $variant),+ }
        impl $name {
            pub const ALL: &'static [$name] = &[$($name::$variant),+];
            pub fn as_str(&self) -> &'static str { match self { $($name::$variant => $text),+ } }
        }
    };
}

string_enum!(MediaKind { Video = "video", Audio = "audio", Image = "image", Subtitle = "subtitle" });
string_enum!(AssetRole {
    MasterAudio = "master_audio", VocalGuide = "vocal_guide", MrGuide = "mr_guide",
    Singer1 = "singer1", Singer2 = "singer2", Dance = "dance", Drama = "drama",
    Dialogue = "dialogue", Sfx = "sfx", Bgm = "bgm", Reaction = "reaction", Speaker = "speaker",
    Other = "other",
});
string_enum!(PoolStatus {
    ActiveValid = "active_valid", UnusableQuarantined = "unusable_quarantined",
    ReserveUnselected = "reserve_unselected", ReferenceIsolated = "reference_isolated",
});
string_enum!(QuarantineReason {
    UnalignedRaw = "unaligned_raw", StyleMismatch = "style_mismatch", SpecMismatch = "spec_mismatch",
    TrimMismatch = "trim_mismatch", LipDrift = "lip_drift", SpeakerMismatch = "speaker_mismatch",
    Blur = "blur", Artifact = "artifact", Other = "other",
});
string_enum!(AssetStatus {
    Online = "online", Verifying = "verifying", Offline = "offline", HashMismatch = "hash_mismatch",
});
string_enum!(TrackKind {
    VideoPrimary = "video_primary", VideoOverlay = "video_overlay", AudioMaster = "audio_master",
    AudioVocalGuide = "audio_vocal_guide", AudioMrGuide = "audio_mr_guide", AudioSfx = "audio_sfx",
    AudioDialogue = "audio_dialogue", AudioBgm = "audio_bgm", Subtitle = "subtitle",
});

impl AssetRole {
    /// Guide stems are preview-only: they are audible in preview and auto-excluded from exports.
    pub fn is_guide_audio(self) -> bool {
        matches!(self, AssetRole::VocalGuide | AssetRole::MrGuide)
    }
}

impl TrackKind {
    /// Guide tracks are preview-only: they are audible in preview and auto-excluded from exports.
    pub fn is_guide_audio(self) -> bool {
        matches!(self, TrackKind::AudioVocalGuide | TrackKind::AudioMrGuide)
    }
}
string_enum!(CreatedBy { Human = "human", AiSolver = "ai_solver", SplitPreserve = "split_preserve" });
string_enum!(TransitionKind { Dissolve = "dissolve", Wipe = "wipe", FadeIn = "fade_in", FadeOut = "fade_out" });
string_enum!(SpeedRampKind { Interpolated = "interpolated", OpticalFlow = "optical_flow" });
string_enum!(KeyframeProperty {
    X = "x", Y = "y", ScaleX = "scale_x", ScaleY = "scale_y", Opacity = "opacity",
});
string_enum!(SequenceKind { Mv = "mv", Shorts = "shorts" });
string_enum!(BeatGridStatus {
    CompleteFrozen = "COMPLETE_FROZEN", PartialCuesOnly = "PARTIAL_CUES_ONLY", Missing = "MISSING",
});
string_enum!(BeatKind { DownbeatGrid = "downbeat_grid", ChoreoCue = "choreo_cue", PartBoundary = "part_boundary" });
string_enum!(MarkerSource { Manual = "manual", Auto = "auto", DocumentCue = "document_cue" });
string_enum!(VerifiedBy { Auto = "auto", Human = "human" });
string_enum!(TagTier { Min = "min", Extended = "extended" });
string_enum!(Usability { Usable = "usable", Unusable = "unusable" });
string_enum!(LockCode {
    L01 = "LOCK-01", L02 = "LOCK-02", L03 = "LOCK-03", L04 = "LOCK-04", L05 = "LOCK-05",
});
string_enum!(LockType {
    TimeContentAbsolute = "TIME_CONTENT_ABSOLUTE", SyncCorrespondence = "SYNC_CORRESPONDENCE",
    VisualSelection = "VISUAL_SELECTION", BoundaryManual = "BOUNDARY_MANUAL", RelativeTiming = "RELATIVE_TIMING",
});
string_enum!(LockStrength { AiGuard = "AI_GUARD", HardLock = "HARD_LOCK" });
string_enum!(SyncPolicy { PinnedFixed0f = "PINNED_FIXED_0F", SyncTestOrNewPick = "SYNC_TEST_OR_NEW_PICK" });
string_enum!(RelativeAnchorKind {
    Speaker = "speaker", DialogueEnd = "dialogue_end", Pause = "pause", Reversal = "reversal",
});
string_enum!(BranchStatus {
    Ready = "ready", PartiallyApplied = "partially_applied", Applied = "applied",
    AvailableForRedo = "available_for_redo", Stale = "stale", Rejected = "rejected",
});
string_enum!(OpType {
    SplitClip = "SPLIT_CLIP", ReplaceClip = "REPLACE_CLIP", TrimEdge = "TRIM_EDGE",
    MoveClip = "MOVE_CLIP", DeleteClip = "DELETE_CLIP",
});
string_enum!(Decision { Undecided = "undecided", Accept = "accept", Reject = "reject" });
string_enum!(DependencyKind {
    Transition = "transition", AudioOverlap = "audio_overlap", SpeedRamp = "speed_ramp",
    KeyframeInterpolation = "keyframe_interpolation", SyncParent = "sync_parent",
});
string_enum!(ApprovalSource { GuiHuman = "gui_human", CliHuman = "cli_human" });
string_enum!(ActionKind {
    ApplyBundles = "APPLY_BUNDLES", HumanManualEdit = "HUMAN_MANUAL_EDIT", Undo = "UNDO", Redo = "REDO",
});
string_enum!(UndoOpKind { Restore = "restore", Remove = "remove", Insert = "insert" });
string_enum!(UndoTarget { Timeline = "timeline", LockTable = "lock_table", CumulativeProtected = "cumulative_protected" });
string_enum!(SplitRole { Tuning = "tuning", Evaluation = "evaluation" });
string_enum!(MethodId {
    AFcp = "A_fcp", BConcat = "B_concat", CProposedSim = "C_proposed_sim", DBeatRoleOnly = "D_beat_role_only",
});
string_enum!(Outcome {
    Pass = "PASS", BlockedAsExpected = "BLOCKED_AS_EXPECTED", Fail = "FAIL", FailStop = "FAIL_STOP",
    Hold = "HOLD", ToolCapabilityUnsupported = "TOOL_CAPABILITY_UNSUPPORTED", NotRun = "NOT_RUN",
});
string_enum!(DiffOpKind {
    ReplaceSegment = "REPLACE_SEGMENT", SplitOnly = "SPLIT_ONLY", TrimEdge = "TRIM_EDGE",
    MoveRipple = "MOVE_RIPPLE", SpeedChange = "SPEED_CHANGE", LockChange = "LOCK_CHANGE",
});
string_enum!(
    /// The 13 diagnostics of IR §5.3.
    ConflictCode {
    StaleRevision = "CONFLICT_STALE_REVISION", LockViolation = "CONFLICT_LOCK_VIOLATION",
    BoundaryIntrusion = "CONFLICT_BOUNDARY_INTRUSION", DependentBundle = "CONFLICT_DEPENDENT_BUNDLE",
    SyncDrift = "CONFLICT_SYNC_DRIFT", RippleBlocked = "CONFLICT_RIPPLE_BLOCKED",
    FlashFrame = "CONFLICT_FLASH_FRAME", SourceShortage = "CONFLICT_SOURCE_SHORTAGE",
    UnapprovedSpeed = "CONFLICT_UNAPPROVED_SPEED", GapOrDuration = "CONFLICT_GAP_OR_DURATION",
    UnusableOrIsolated = "CONFLICT_UNUSABLE_OR_ISOLATED", GuideAudioLeak = "CONFLICT_GUIDE_AUDIO_LEAK",
    AssetOffline = "CONFLICT_ASSET_OFFLINE",
});
string_enum!(FitMode { Undecided = "UNDECIDED_PENDING_HUMAN_CHECK_4", Letterbox = "letterbox", Crop = "crop", Stretch = "stretch" });
string_enum!(SavingStatus { Value = "VALUE", Hold = "HOLD" });

// ---------------------------------------------------------------- sequence & assets

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OutputPolicy {
    /// Asset roles allowed to reach the exported mix.
    pub allowed_audio_roles: Vec<AssetRole>,
    /// MV sequences must keep the embedded audio of video sources muted.
    pub embedded_audio_allowed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Sequence {
    pub sequence_id: Id,
    pub name: String,
    pub kind: SequenceKind,
    pub width: u32,
    pub height: u32,
    pub aspect_ratio: String,
    pub fps: Fps,
    pub audio_sample_rate: u32,
    pub color_space: String,
    pub target_duration: RationalTime,
    pub origin_binding: Option<OriginBinding>,
    pub template_version: Option<String>,
    pub output_policy: OutputPolicy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VfrPtsEntry {
    pub pts: RationalTime,
    #[serde(with = "wire")]
    pub frame_index: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MediaAsset {
    pub asset_id: Id,
    pub rel_path: String,
    pub content_sha256: String,
    pub media_kind: MediaKind,
    pub role: AssetRole,
    pub sub_role: Option<String>,
    pub source_part_id: Option<String>,
    pub pool_status: PoolStatus,
    pub quarantine_reason: Option<QuarantineReason>,
    pub stream_timebase: u32,
    pub source_start: RationalTime,
    pub duration: RationalTime,
    pub embedded_audio_present: bool,
    pub proxy_map_ref: Option<String>,
    pub vfr_pts_map: Option<Vec<VfrPtsEntry>>,
    pub status: AssetStatus,
    pub rights_note: String,
}

// ---------------------------------------------------------------- timeline

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Track {
    pub track_id: Id,
    pub kind: TrackKind,
    pub order: u32,
    pub magnetic_mode: bool,
    pub muted: bool,
    #[serde(default)]
    pub solo: bool,
    pub export_enabled: bool,
}

impl Track {
    /// True when this track contributes to preview/export output.
    /// Mute always wins; when any track is soloed, only soloed tracks output.
    pub fn is_output_active(&self, any_solo: bool) -> bool {
        !self.muted && (!any_solo || self.solo)
    }
}

impl TimelineState {
    pub fn any_solo(&self) -> bool {
        self.tracks.iter().any(|t| t.solo)
    }

    pub fn is_track_output_active(&self, track: &Track) -> bool {
        track.is_output_active(self.any_solo())
    }
}

impl Project {
    pub fn any_track_solo(&self) -> bool {
        self.timeline.any_solo()
    }

    pub fn is_track_output_active(&self, track: &Track) -> bool {
        self.timeline.is_track_output_active(track)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Crop {
    #[serde(with = "wire")]
    pub top_micro: i64,
    #[serde(with = "wire")]
    pub right_micro: i64,
    #[serde(with = "wire")]
    pub bottom_micro: i64,
    #[serde(with = "wire")]
    pub left_micro: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Keyframe {
    pub time: RationalTime,
    pub property: KeyframeProperty,
    #[serde(with = "wire")]
    pub value_micro: i64,
}

/// Fixed-point transform: every real number is an integer count of millionths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transform {
    #[serde(with = "wire")]
    pub x_micro: i64,
    #[serde(with = "wire")]
    pub y_micro: i64,
    #[serde(with = "wire")]
    pub scale_x_micro: i64,
    #[serde(with = "wire")]
    pub scale_y_micro: i64,
    pub crop: Crop,
    #[serde(with = "wire")]
    pub opacity_micro: i64,
    pub keyframes: Vec<Keyframe>,
}

impl Transform {
    pub fn identity() -> Transform {
        Transform {
            x_micro: 0,
            y_micro: 0,
            scale_x_micro: 1_000_000,
            scale_y_micro: 1_000_000,
            crop: Crop {
                top_micro: 0,
                right_micro: 0,
                bottom_micro: 0,
                left_micro: 0,
            },
            opacity_micro: 1_000_000,
            keyframes: vec![],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AudioLink {
    pub linked_audio_clip_id: Option<Id>,
    #[serde(with = "wire")]
    pub gain_milli_db: i64,
    pub muted: bool,
    pub l_cut_offset: RationalTime,
    pub audio_tail_range: Option<TimeRange>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SyncParent {
    pub parent_clip_id: Option<Id>,
    pub offset: RationalTime,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    pub kind: TransitionKind,
    pub duration: RationalTime,
    pub spans_adjacent_frames: u32,
    /// Only an explicitly approved transition may overlap clips on one track.
    pub approved: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpeedRamp {
    pub kind: SpeedRampKind,
    pub tl_range: TimeRange,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ClipOrigin {
    pub created_by: CreatedBy,
    #[serde(with = "wire")]
    pub created_at_rev: i64,
    pub split_from_clip_id: Option<Id>,
}

fn default_clip_enabled() -> bool {
    true
}

string_enum!(EffectKind { Video = "video", Audio = "audio" });
string_enum!(EffectApplyMode { Append = "append", Replace = "replace" });
impl Default for EffectApplyMode {
    fn default() -> Self { EffectApplyMode::Append }
}

fn normalize_effect_param_value(value: serde_json::Value) -> serde_json::Value {
    match value {
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                serde_json::Value::Number(i.into())
            } else if let Some(u) = n.as_u64() {
                serde_json::Value::Number(u.into())
            } else if let Some(f) = n.as_f64() {
                if f.is_finite() && f.fract() == 0.0 && f >= i64::MIN as f64 && f <= i64::MAX as f64 {
                    serde_json::Value::Number((f as i64).into())
                } else if f.is_finite() {
                    serde_json::Value::String(format!("{f}"))
                } else {
                    serde_json::Value::String("0".into())
                }
            } else {
                serde_json::Value::Null
            }
        }
        serde_json::Value::Array(items) => serde_json::Value::Array(
            items.into_iter().map(normalize_effect_param_value).collect(),
        ),
        serde_json::Value::Object(map) => serde_json::Value::Object(
            map.into_iter()
                .map(|(k, v)| (k, normalize_effect_param_value(v)))
                .collect(),
        ),
        other => other,
    }
}

fn deserialize_effect_params<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, serde_json::Value>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw = BTreeMap::<String, serde_json::Value>::deserialize(deserializer)?;
    Ok(raw
        .into_iter()
        .map(|(k, v)| (k, normalize_effect_param_value(v)))
        .collect())
}

/// One non-destructive effect layer stacked on a clip. The clip's source media
/// and original clip data are never rewritten; disabling or removing a layer
/// restores the original clip output exactly.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EffectLayer {
    pub id: Id,
    pub kind: EffectKind,
    #[serde(rename = "type")]
    pub effect_type: String,
    #[serde(default = "default_clip_enabled")]
    pub enabled: bool,
    #[serde(default)]
    pub bypass: bool,
    #[serde(default, deserialize_with = "deserialize_effect_params")]
    pub params: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Clip {
    pub clip_id: Id,
    pub track_id: Id,
    pub asset_id: Id,
    pub role_hint: Option<AssetRole>,
    pub sub_role_hint: Option<String>,
    pub src_range: TimeRange,
    pub tl_range: TimeRange,
    pub speed: Speed,
    pub speed_approved: bool,
    pub freeze_pad_frames: u32,
    pub freeze_pad_approved: bool,
    /// When false, the clip is kept on the timeline but excluded from preview,
    /// audio mix, and MP4 export. Missing in older 0.2.1 files defaults to true.
    #[serde(default = "default_clip_enabled")]
    pub enabled: bool,
    pub transform: Transform,
    pub audio_link: AudioLink,
    pub sync_parent: SyncParent,
    pub transition_in: Option<Transition>,
    pub transition_out: Option<Transition>,
    pub speed_ramp: Option<SpeedRamp>,
    pub origin: ClipOrigin,
    /// Non-destructive ordered effect stack (video and audio layers). Missing in
    /// older 0.2.1 files defaults to an empty stack and serializes only when set
    /// so canonical hashes of untouched projects stay stable.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<EffectLayer>,
}

string_enum!(TextClipPosition {
    TopLeft = "top_left", TopCenter = "top_center", TopRight = "top_right",
    MiddleLeft = "middle_left", MiddleCenter = "middle_center", MiddleRight = "middle_right",
    BottomLeft = "bottom_left", BottomCenter = "bottom_center", BottomRight = "bottom_right",
});

fn default_text_preset() -> String { "subtitle".into() }
fn default_text_font_family() -> String { "AppleSDGothicNeo".into() }
fn default_text_font_size_px() -> u32 { 48 }
fn default_text_color() -> String { "#ffffff".into() }
fn default_text_position() -> TextClipPosition { TextClipPosition::BottomCenter }
fn default_text_background_color() -> String { "#000000".into() }
fn default_text_background_alpha() -> u32 { 176 }
fn default_text_outline_color() -> String { "#000000".into() }
fn default_text_outline_width_px() -> u32 { 2 }

/// Style metadata for a timeline text clip (stored on the subtitle entry).
/// All fields have defaults so partial AI/API payloads normalize predictably.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TextClipStyle {
    #[serde(default = "default_text_preset")]
    pub preset: String,
    #[serde(default = "default_text_font_family", alias = "fontFamily")]
    pub font_family: String,
    #[serde(default = "default_text_font_size_px", alias = "fontSizePx")]
    pub font_size_px: u32,
    #[serde(default = "default_text_color")]
    pub color: String,
    #[serde(default = "default_text_position")]
    pub position: TextClipPosition,
    #[serde(default = "default_text_background_color", alias = "backgroundColor")]
    pub background_color: String,
    #[serde(default = "default_text_background_alpha", alias = "backgroundAlpha")]
    pub background_alpha: u32,
    #[serde(default = "default_text_outline_color", alias = "outlineColor")]
    pub outline_color: String,
    #[serde(default = "default_text_outline_width_px", alias = "outlineWidthPx")]
    pub outline_width_px: u32,
}

impl Default for TextClipStyle {
    fn default() -> Self {
        Self {
            preset: default_text_preset(),
            font_family: default_text_font_family(),
            font_size_px: default_text_font_size_px(),
            color: default_text_color(),
            position: default_text_position(),
            background_color: default_text_background_color(),
            background_alpha: default_text_background_alpha(),
            outline_color: default_text_outline_color(),
            outline_width_px: default_text_outline_width_px(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Subtitle {
    pub subtitle_id: Id,
    pub track_id: Id,
    pub tl_range: TimeRange,
    pub text: String,
    pub language: String,
    pub font_sha256: Option<String>,
    /// Text clip style; omitted for legacy unstyled subtitles so existing
    /// canonical hashes stay stable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<TextClipStyle>,
}

// ---------------------------------------------------------------- markers & tags

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Beat {
    pub beat_id: Id,
    pub kind: BeatKind,
    pub time: RationalTime,
    #[serde(default, with = "wire::opt")]
    pub bar_index: Option<i64>,
    #[serde(default, with = "wire::opt")]
    pub beat_in_bar: Option<i64>,
    pub is_downbeat: Option<bool>,
    pub cut_intent: bool,
    pub source: MarkerSource,
    pub human_verified: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SongSection {
    pub section_id: Id,
    pub label: String,
    pub tl_range: TimeRange,
    pub evidence_source: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VocalSyncAnchor {
    pub anchor_id: Id,
    pub asset_id: Id,
    pub src_time: RationalTime,
    pub song_time: RationalTime,
    pub phoneme_or_lyric: String,
    pub quality_tolerance_frames: u32,
    pub verified_by: VerifiedBy,
    pub verification_note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DialogueSegment {
    pub segment_id: Id,
    pub speaker_id: Id,
    pub tl_range: TimeRange,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DialoguePause {
    pub pause_id: Id,
    pub tl_range: TimeRange,
    pub min_frames: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReversalPoint {
    pub point_id: Id,
    pub first_frame_time: RationalTime,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Markers {
    pub beat_grid_status: BeatGridStatus,
    pub beats: Vec<Beat>,
    pub song_sections: Vec<SongSection>,
    pub vocal_sync_anchors: Vec<VocalSyncAnchor>,
    pub dialogue_segments: Vec<DialogueSegment>,
    pub dialogue_pauses: Vec<DialoguePause>,
    pub reversal_points: Vec<ReversalPoint>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UserMarkerKind {
    Point,
    Range,
}

/// One user-placed timeline marker. Separate from analysis markers
/// (`TimelineState::markers`) and never part of render output.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UserMarker {
    #[serde(rename = "marker_id")]
    pub marker_id: Id,
    pub kind: UserMarkerKind,
    #[serde(with = "wire")]
    pub start_frame: i64,
    #[serde(with = "wire")]
    pub end_frame: i64,
    pub name: String,
    pub color: String,
    pub source: String,
}

/// User marker layer stored at `project.marker_layer`. Never rendered.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarkerLayer {
    #[serde(with = "wire")]
    pub schema_version: i64,
    pub render_include: bool,
    pub markers: Vec<UserMarker>,
}

impl Default for MarkerLayer {
    fn default() -> Self {
        MarkerLayer {
            schema_version: USER_MARKER_SCHEMA_VERSION,
            render_include: false,
            markers: Vec::new(),
        }
    }
}

pub const USER_MARKER_SCHEMA_VERSION: i64 = 1;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SegmentTag {
    pub tag_id: Id,
    pub asset_id: Id,
    pub src_range: TimeRange,
    pub tier: TagTier,
    pub role: AssetRole,
    pub sub_role: Option<String>,
    pub usability: Usability,
    pub unusable_reason: Option<QuarantineReason>,
    pub category: String,
    pub value: String,
    pub evidence_time: RationalTime,
    #[serde(with = "wire")]
    pub confidence_ppm: i64,
    pub human_verified: bool,
}

// ---------------------------------------------------------------- locks

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LockScope {
    pub track_ids: Vec<Id>,
    pub clip_ids: Vec<Id>,
    pub tl_range: TimeRange,
    pub edge_times: Vec<RationalTime>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RelativeAnchor {
    pub kind: RelativeAnchorKind,
    pub ref_id: Id,
    pub min_gap_frames: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LockConstraints {
    pub sync_policy: Option<SyncPolicy>,
    pub anchor_ids: Vec<Id>,
    pub tolerance_frames: u32,
    pub allow_speed_change: bool,
    pub allow_ripple_shift: bool,
    pub guard_adjacent_transition: bool,
    pub guard_audio_overlap: bool,
    pub guard_speed_ramp: bool,
    pub preserve_clip_id: bool,
    pub relative_anchor: Option<RelativeAnchor>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LockEntry {
    pub lock_id: Id,
    pub lock_code: LockCode,
    pub lock_type: LockType,
    pub strength: LockStrength,
    pub scope: LockScope,
    pub constraints: LockConstraints,
    #[serde(with = "wire")]
    pub created_at_rev: i64,
    pub created_by: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProtectedEntry {
    pub lock_id: Id,
    #[serde(with = "wire")]
    pub since_rev: i64,
    pub origin_case: String,
    pub strength: LockStrength,
    pub frame_fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CumulativeProtectedSet {
    #[serde(with = "wire")]
    pub as_of_rev: i64,
    pub protected_lock_id_set: Vec<Id>,
    pub entries: Vec<ProtectedEntry>,
}

// ---------------------------------------------------------------- project

fn is_false(v: &bool) -> bool {
    !*v
}

/// Everything the time axis shows: the first of the four hashed states.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TimelineState {
    pub sequence: Sequence,
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
    pub subtitles: Vec<Subtitle>,
    pub markers: Markers,
    /// Overlap mode: dragging a clip onto another clip creates non-destructive
    /// crossfade fade layers over the overlap instead of pushing/covering.
    /// Missing in older 0.2.1 files defaults to false and is omitted when false
    /// so canonical hashes of untouched projects stay stable.
    #[serde(default, skip_serializing_if = "is_false")]
    pub overlap_mode: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    pub schema_version: String,
    pub project_id: Id,
    #[serde(with = "wire")]
    pub current_rev: i64,
    #[serde(with = "wire")]
    pub audit_seq: i64,
    pub active_branch_id: Option<Id>,
    pub assets: Vec<MediaAsset>,
    pub segment_tags: Vec<SegmentTag>,
    pub timeline: TimelineState,
    pub lock_table: Vec<LockEntry>,
    pub cumulative_protected_set: CumulativeProtectedSet,
    /// User-placed markers. Absent in older project JSON -> empty layer.
    #[serde(default)]
    pub marker_layer: MarkerLayer,
}

// ---------------------------------------------------------------- edit flow

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditIntent {
    pub intent_id: Id,
    pub case_id: String,
    #[serde(with = "wire")]
    pub base_rev: i64,
    pub target_tracks: Vec<Id>,
    pub allowed_ranges: Vec<TimeRange>,
    pub allowed_properties: Vec<String>,
    pub respected_locks: Vec<Id>,
    pub prompt_summary: String,
    pub ruleset_version: String,
    pub requested_by: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditOp {
    pub op_id: Id,
    pub op_type: OpType,
    pub target_clip_id: Id,
    pub split_time: Option<RationalTime>,
    pub resulting_clip_ids: Vec<Id>,
    pub new_clip_id: Option<Id>,
    pub new_asset_id: Option<Id>,
    pub new_src_range: Option<TimeRange>,
    pub new_speed: Option<Speed>,
    pub new_audio_muted: Option<bool>,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AutoLock {
    pub lock_id: Id,
    pub lock_code: LockCode,
    pub lock_type: LockType,
    pub strength: LockStrength,
    pub tl_range: TimeRange,
    pub guard_adjacent_transition: bool,
    pub guard_audio_overlap: bool,
    pub guard_speed_ramp: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Dependency {
    pub kind: DependencyKind,
    pub at_time: RationalTime,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReviewBundle {
    pub bundle_id: Id,
    pub tl_range: TimeRange,
    pub requires_split_at: Vec<RationalTime>,
    pub cross_boundary_dependencies: Vec<Dependency>,
    /// Fragments of 3 frames or fewer newly left by applying this bundle.
    pub new_short_fragments_le_3f: Vec<TimeRange>,
    pub ops: Vec<EditOp>,
    pub auto_locks_on_accept: Vec<AutoLock>,
    pub dependencies: Vec<Dependency>,
    pub decision: Decision,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RejectionEntry {
    pub bundle_id: Id,
    #[serde(with = "wire")]
    pub rejected_at_rev: i64,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CandidateBranch {
    pub branch_id: Id,
    pub intent_id: Id,
    #[serde(with = "wire")]
    pub parent_rev: i64,
    pub hypothesis_label: String,
    pub status: BranchStatus,
    /// Set when the branch is restored for redo after an Undo.
    pub available_for_redo: bool,
    pub bundles: Vec<ReviewBundle>,
    pub rejection_log: Vec<RejectionEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ApplyRequest {
    pub request_id: Id,
    pub idempotency_key: String,
    pub project_id: Id,
    pub intent_id: Id,
    #[serde(with = "wire")]
    pub base_rev: i64,
    pub branch_id: Id,
    pub selected_bundle_ids: Vec<Id>,
    pub explicit_flash_confirm_ranges: Vec<TimeRange>,
    pub payload_hash: String,
    pub approval_source: ApprovalSource,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UndoOp {
    pub target: UndoTarget,
    pub op: UndoOpKind,
    pub target_id: Id,
    pub prior_hash: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UndoPayload {
    pub prev_timeline_delta: Vec<UndoOp>,
    pub prev_lock_table_delta: Vec<UndoOp>,
    pub prev_cumulative_protected_delta: Vec<UndoOp>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RevisionRecord {
    #[serde(with = "wire")]
    pub audit_seq: i64,
    #[serde(with = "wire")]
    pub rev: i64,
    #[serde(with = "wire")]
    pub parent_rev: i64,
    #[serde(default, with = "wire::opt")]
    pub restored_target_rev: Option<i64>,
    pub action_kind: ActionKind,
    pub source_branch_id: Option<Id>,
    pub applied_bundle_ids: Vec<Id>,
    pub directly_edited_lock_ids: Vec<Id>,
    pub undo_payload: UndoPayload,
    /// Pointer value before this revision; restored by Undo.
    pub prev_active_branch_id: Option<Id>,
    pub state_hash: String,
    pub frame_map_hash: String,
    pub attempt_id: Option<Id>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotMeta {
    #[serde(with = "wire")]
    pub snapshot_audit_seq: i64,
    #[serde(with = "wire")]
    pub snapshot_rev: i64,
    pub active_branch_id: Option<Id>,
    pub state_hash: String,
    pub frame_map_hash: String,
}

// ---------------------------------------------------------------- attempts & diffs

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FirstMismatch {
    pub at_time: RationalTime,
    pub track_id: Id,
    pub attribute: String,
    pub expected: String,
    pub actual: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StopLineTriggers {
    #[serde(with = "wire")]
    pub master_audio_corrupted: i64,
    #[serde(with = "wire")]
    pub lock_breach: i64,
    #[serde(with = "wire")]
    pub unintended_change: i64,
    #[serde(with = "wire")]
    pub undo_failure: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UxRecoveryCheck {
    #[serde(with = "wire")]
    pub approval_count: i64,
    pub focus_restored_to_timeline: bool,
    pub selection_and_playhead_restored: bool,
    pub post_close_b_trim_undo_ok: bool,
    pub ime_composing_keys_isolated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Verdicts {
    pub astra_verdict: Option<String>,
    pub neon_independent_verdict: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StageTime {
    pub stage_id: String,
    #[serde(default, with = "wire::opt")]
    pub human_active_ms: Option<i64>,
    #[serde(default, with = "wire::opt")]
    pub elapsed_total_ms: Option<i64>,
    #[serde(default, with = "wire::opt")]
    pub existing_ai_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavingEntry {
    pub column: String,
    pub baseline_method_id: Option<MethodId>,
    #[serde(default, with = "wire::opt")]
    pub saving_permille: Option<i64>,
    pub status: SavingStatus,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TimeRecord {
    pub time_record_ref: String,
    pub stages: Vec<StageTime>,
    pub saving_calculations: Vec<SavingEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AttemptRecord {
    pub attempt_id: Id,
    pub song_id: String,
    pub split_role: SplitRole,
    pub method_id: MethodId,
    pub run_order: u32,
    pub case_id: String,
    pub variant_id: String,
    pub is_injected_fault_test: bool,
    #[serde(with = "wire")]
    pub base_rev: i64,
    #[serde(default, with = "wire::opt")]
    pub resulting_rev: Option<i64>,
    pub pre_snapshot_ref: Option<String>,
    pub post_snapshot_ref: Option<String>,
    pub expected_summary: String,
    pub actual_summary: String,
    pub first_mismatch: Option<FirstMismatch>,
    pub outcome: Outcome,
    pub stop_line_triggers: StopLineTriggers,
    #[serde(with = "wire")]
    pub blocked_success_count: i64,
    pub ux_recovery_check: UxRecoveryCheck,
    pub verdicts: Verdicts,
    pub time_record: Option<TimeRecord>,
    pub blind_review_ref: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiffOp {
    pub op_kind: DiffOpKind,
    pub track_id: Id,
    pub tl_range: TimeRange,
    pub before_clip_ids: Vec<Id>,
    pub after_clip_ids: Vec<Id>,
    pub boundaries_removed: Vec<RationalTime>,
    pub boundaries_added: Vec<RationalTime>,
    pub frame_equivalence_preserved: bool,
    pub within_allowed_ranges: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InvariantsCheck {
    #[serde(with = "wire")]
    pub outside_allowed_range_frame_diffs: i64,
    #[serde(with = "wire")]
    pub cumulative_lock_violations: i64,
    #[serde(with = "wire")]
    pub locked_clip_id_changes: i64,
    #[serde(with = "wire")]
    pub gap_frames_introduced: i64,
    #[serde(with = "wire")]
    pub overlap_frames_introduced: i64,
    #[serde(with = "wire")]
    pub freeze_pad_frames_introduced: i64,
    #[serde(with = "wire")]
    pub reverse_ripple_events: i64,
    #[serde(with = "wire")]
    pub duration_delta_frames: i64,
    #[serde(with = "wire")]
    pub unapproved_speed_changes: i64,
    #[serde(with = "wire")]
    pub unconfirmed_new_flash_frames_detected: i64,
    #[serde(with = "wire")]
    pub unusable_take_selected: i64,
    #[serde(with = "wire")]
    pub embedded_video_audio_unmuted: i64,
    #[serde(with = "wire")]
    pub guide_audio_export_leaks: i64,
    pub master_audio_integrity_equal: bool,
    pub all_tracks_outside_allowed_hash_equal: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct QualityGateCheck {
    #[serde(default, with = "wire::opt")]
    pub vocal_anchors_within_2f_count: Option<i64>,
    #[serde(default, with = "wire::opt")]
    pub designated_beats_within_1f_permille: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiffReport {
    #[serde(with = "wire")]
    pub from_rev: i64,
    #[serde(with = "wire")]
    pub to_rev: i64,
    pub allowed_ranges: Vec<TimeRange>,
    pub first_mismatch: Option<FirstMismatch>,
    pub diff_ops: Vec<DiffOp>,
    pub invariants_check: InvariantsCheck,
    pub quality_gate_check: QualityGateCheck,
}

// ---------------------------------------------------------------- diagnostics

/// Fixed external form (IR 0.2.1): exactly these three keys.
/// `{"primary_code":"CONFLICT_LOCK_VIOLATION","secondary_codes":["CONFLICT_SYNC_DRIFT"],"signed_drift_frames":-1}`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConflictDiagnostic {
    pub primary_code: ConflictCode,
    pub secondary_codes: Vec<ConflictCode>,
    #[serde(default, with = "wire::opt")]
    pub signed_drift_frames: Option<i64>,
}

/// Payload that travels beside a diagnostic; unused members are `null`/empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiagnosticDetail {
    pub at_time: Option<RationalTime>,
    pub boundary_time: Option<RationalTime>,
    pub violated_lock_ids: Vec<Id>,
    pub affected_ranges: Vec<TimeRange>,
    pub asset_id: Option<Id>,
    pub anchor_id: Option<Id>,
    pub sync_policy: Option<SyncPolicy>,
    #[serde(default, with = "wire::opt")]
    pub shortage_frames: Option<i64>,
    #[serde(default, with = "wire::opt")]
    pub shift_frames: Option<i64>,
    pub first_displaced_lock_boundary: Option<RationalTime>,
    pub suggested_resolutions: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiagnosticEnvelope {
    pub diagnostic: ConflictDiagnostic,
    pub detail: DiagnosticDetail,
}

// ---------------------------------------------------------------- recipe & ruleset

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecipeAsset {
    pub asset_id: Id,
    pub content_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecipeFont {
    pub font_id: Id,
    #[serde(default)]
    pub path: String,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecipeBoundary {
    pub track_id: Id,
    pub clip_id: Id,
    #[serde(with = "wire")]
    pub tl_start_frame: i64,
    #[serde(with = "wire")]
    pub tl_end_frame: i64,
    #[serde(with = "wire")]
    pub src_start_unit: i64,
    #[serde(with = "wire")]
    pub tl_start_sample: i64,
    #[serde(with = "wire")]
    pub tl_end_sample: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MixNode {
    pub node_id: Id,
    pub track_id: Id,
    #[serde(with = "wire")]
    pub gain_milli_db: i64,
    pub export_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolVersion {
    pub tool: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BlindNormalization {
    pub target_width: u32,
    pub target_height: u32,
    pub fit_mode: FitMode,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenderRecipe {
    pub project_id: Id,
    #[serde(with = "wire")]
    pub confirmed_rev: i64,
    pub assets: Vec<RecipeAsset>,
    pub fonts: Vec<RecipeFont>,
    pub boundaries: Vec<RecipeBoundary>,
    pub effect_order: Vec<String>,
    pub color_transform: String,
    pub mix_graph: Vec<MixNode>,
    pub tool_versions: Vec<ToolVersion>,
    pub blind_normalization: Option<BlindNormalization>,
    pub recipe_hash: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SectionRoleRule {
    pub rule_id: Id,
    pub section_role: String,
    pub clip_role: AssetRole,
    /// Share of the section length, e.g. 1/4. Never an absolute frame count.
    pub relative_length: Fraction,
    pub alignment: String,
    pub protection_policy_template: String,
    pub style: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HypothesisPreset {
    pub preset_id: Id,
    pub label: String,
    pub rule_ids: Vec<Id>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MontageRuleset {
    pub ruleset_id: Id,
    pub version: String,
    pub section_role_rules: Vec<SectionRoleRule>,
    pub hypothesis_presets: Vec<HypothesisPreset>,
    pub forbidden_conditions: Vec<String>,
    pub fallback_order: Vec<String>,
}

// ---------------------------------------------------------------- review pack

/// MV-R1 edit flow documents that travel together in one exchange file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditHistory {
    pub edit_intent: EditIntent,
    pub candidate_branch: CandidateBranch,
    pub apply_request: ApplyRequest,
    pub revision_record: RevisionRecord,
    pub snapshot_meta: SnapshotMeta,
    pub attempt_record: AttemptRecord,
    pub diff_report: DiffReport,
}
