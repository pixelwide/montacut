// IR 0.2.1 schema for TypeScript. Mirrors engine/crates/montacut-ir/src/model.rs and time.rs.
// Bootstrapped from the Rust definitions, then maintained by hand; the Rust -> TS -> Rust loop in
// roundtrip.test.ts fails when a member, enum value or type differs on either side.
//
// Wire rules: i64 -> bigint (JSON number when |n| <= 2^53-1, decimal string otherwise),
// u32 -> number, absent or null optional members -> null, unknown members are errors.

import { S, type Infer } from './schema';

export const MediaKind = S.enum(['video', 'audio', 'image', 'subtitle'] as const);
export type MediaKind = Infer<typeof MediaKind>;

export const AssetRole = S.enum(['master_audio', 'vocal_guide', 'mr_guide', 'singer1', 'singer2', 'dance', 'drama', 'dialogue', 'sfx', 'bgm', 'reaction', 'speaker', 'other'] as const);
export type AssetRole = Infer<typeof AssetRole>;

export const PoolStatus = S.enum(['active_valid', 'unusable_quarantined', 'reserve_unselected', 'reference_isolated'] as const);
export type PoolStatus = Infer<typeof PoolStatus>;

export const QuarantineReason = S.enum(['unaligned_raw', 'style_mismatch', 'spec_mismatch', 'trim_mismatch', 'lip_drift', 'speaker_mismatch', 'blur', 'artifact', 'other'] as const);
export type QuarantineReason = Infer<typeof QuarantineReason>;

export const AssetStatus = S.enum(['online', 'verifying', 'offline', 'hash_mismatch'] as const);
export type AssetStatus = Infer<typeof AssetStatus>;

export const TrackKind = S.enum(['video_primary', 'video_overlay', 'audio_master', 'audio_vocal_guide', 'audio_mr_guide', 'audio_sfx', 'audio_dialogue', 'audio_bgm', 'subtitle'] as const);
export type TrackKind = Infer<typeof TrackKind>;

export const CreatedBy = S.enum(['human', 'ai_solver', 'split_preserve'] as const);
export type CreatedBy = Infer<typeof CreatedBy>;

export const TransitionKind = S.enum(['dissolve', 'wipe', 'fade_in', 'fade_out'] as const);
export type TransitionKind = Infer<typeof TransitionKind>;

export const SpeedRampKind = S.enum(['interpolated', 'optical_flow'] as const);
export type SpeedRampKind = Infer<typeof SpeedRampKind>;

export const KeyframeProperty = S.enum(['x', 'y', 'scale_x', 'scale_y', 'opacity'] as const);
export type KeyframeProperty = Infer<typeof KeyframeProperty>;

export const SequenceKind = S.enum(['mv', 'shorts'] as const);
export type SequenceKind = Infer<typeof SequenceKind>;

export const BeatGridStatus = S.enum(['COMPLETE_FROZEN', 'PARTIAL_CUES_ONLY', 'MISSING'] as const);
export type BeatGridStatus = Infer<typeof BeatGridStatus>;

export const BeatKind = S.enum(['downbeat_grid', 'choreo_cue', 'part_boundary'] as const);
export type BeatKind = Infer<typeof BeatKind>;

export const MarkerSource = S.enum(['manual', 'auto', 'document_cue'] as const);
export type MarkerSource = Infer<typeof MarkerSource>;

export const VerifiedBy = S.enum(['auto', 'human'] as const);
export type VerifiedBy = Infer<typeof VerifiedBy>;

export const TagTier = S.enum(['min', 'extended'] as const);
export type TagTier = Infer<typeof TagTier>;

export const Usability = S.enum(['usable', 'unusable'] as const);
export type Usability = Infer<typeof Usability>;

export const LockCode = S.enum(['LOCK-01', 'LOCK-02', 'LOCK-03', 'LOCK-04', 'LOCK-05'] as const);
export type LockCode = Infer<typeof LockCode>;

export const LockType = S.enum(['TIME_CONTENT_ABSOLUTE', 'SYNC_CORRESPONDENCE', 'VISUAL_SELECTION', 'BOUNDARY_MANUAL', 'RELATIVE_TIMING'] as const);
export type LockType = Infer<typeof LockType>;

export const LockStrength = S.enum(['AI_GUARD', 'HARD_LOCK'] as const);
export type LockStrength = Infer<typeof LockStrength>;

export const SyncPolicy = S.enum(['PINNED_FIXED_0F', 'SYNC_TEST_OR_NEW_PICK'] as const);
export type SyncPolicy = Infer<typeof SyncPolicy>;

export const RelativeAnchorKind = S.enum(['speaker', 'dialogue_end', 'pause', 'reversal'] as const);
export type RelativeAnchorKind = Infer<typeof RelativeAnchorKind>;

export const BranchStatus = S.enum(['ready', 'partially_applied', 'applied', 'available_for_redo', 'stale', 'rejected'] as const);
export type BranchStatus = Infer<typeof BranchStatus>;

export const OpType = S.enum(['SPLIT_CLIP', 'REPLACE_CLIP', 'TRIM_EDGE', 'MOVE_CLIP', 'DELETE_CLIP'] as const);
export type OpType = Infer<typeof OpType>;

export const Decision = S.enum(['undecided', 'accept', 'reject'] as const);
export type Decision = Infer<typeof Decision>;

export const DependencyKind = S.enum(['transition', 'audio_overlap', 'speed_ramp', 'keyframe_interpolation', 'sync_parent'] as const);
export type DependencyKind = Infer<typeof DependencyKind>;

export const ApprovalSource = S.enum(['gui_human', 'cli_human'] as const);
export type ApprovalSource = Infer<typeof ApprovalSource>;

export const ActionKind = S.enum(['APPLY_BUNDLES', 'HUMAN_MANUAL_EDIT', 'UNDO', 'REDO'] as const);
export type ActionKind = Infer<typeof ActionKind>;

export const UndoOpKind = S.enum(['restore', 'remove', 'insert'] as const);
export type UndoOpKind = Infer<typeof UndoOpKind>;

export const UndoTarget = S.enum(['timeline', 'lock_table', 'cumulative_protected'] as const);
export type UndoTarget = Infer<typeof UndoTarget>;

export const SplitRole = S.enum(['tuning', 'evaluation'] as const);
export type SplitRole = Infer<typeof SplitRole>;

export const MethodId = S.enum(['A_fcp', 'B_concat', 'C_proposed_sim', 'D_beat_role_only'] as const);
export type MethodId = Infer<typeof MethodId>;

export const Outcome = S.enum(['PASS', 'BLOCKED_AS_EXPECTED', 'FAIL', 'FAIL_STOP', 'HOLD', 'TOOL_CAPABILITY_UNSUPPORTED', 'NOT_RUN'] as const);
export type Outcome = Infer<typeof Outcome>;

export const DiffOpKind = S.enum(['REPLACE_SEGMENT', 'SPLIT_ONLY', 'TRIM_EDGE', 'MOVE_RIPPLE', 'SPEED_CHANGE', 'LOCK_CHANGE'] as const);
export type DiffOpKind = Infer<typeof DiffOpKind>;

export const ConflictCode = S.enum(['CONFLICT_STALE_REVISION', 'CONFLICT_LOCK_VIOLATION', 'CONFLICT_BOUNDARY_INTRUSION', 'CONFLICT_DEPENDENT_BUNDLE', 'CONFLICT_SYNC_DRIFT', 'CONFLICT_RIPPLE_BLOCKED', 'CONFLICT_FLASH_FRAME', 'CONFLICT_SOURCE_SHORTAGE', 'CONFLICT_UNAPPROVED_SPEED', 'CONFLICT_GAP_OR_DURATION', 'CONFLICT_UNUSABLE_OR_ISOLATED', 'CONFLICT_GUIDE_AUDIO_LEAK', 'CONFLICT_ASSET_OFFLINE'] as const);
export type ConflictCode = Infer<typeof ConflictCode>;

export const FitMode = S.enum(['UNDECIDED_PENDING_HUMAN_CHECK_4', 'letterbox', 'crop', 'stretch'] as const);
export type FitMode = Infer<typeof FitMode>;

export const SavingStatus = S.enum(['VALUE', 'HOLD'] as const);
export type SavingStatus = Infer<typeof SavingStatus>;

export const PtsConversionMode = S.enum(['origin_once_rational'] as const);
export type PtsConversionMode = Infer<typeof PtsConversionMode>;

export const OutputPolicy = S.obj({
  allowed_audio_roles: S.arr(AssetRole),
  embedded_audio_allowed: S.bool,
});
export type OutputPolicy = Infer<typeof OutputPolicy>;

export const Fps = S.obj({
  num: S.u32,
  den: S.u32,
});
export type Fps = Infer<typeof Fps>;

export const RationalTime = S.obj({
  num: S.i64,
  timebase: S.u32,
  rate_den: S.withDefault(S.u32, 1),
});
export type RationalTime = Infer<typeof RationalTime>;

export const Fraction = S.obj({
  num: S.i64,
  den: S.u32,
});
export type Fraction = Infer<typeof Fraction>;

export const Residual = S.obj({
  frames: Fraction,
  audio_samples: Fraction,
});
export type Residual = Infer<typeof Residual>;

export const OriginBinding = S.obj({
  source_video_origin: RationalTime,
  source_audio_origin_sample: S.i64,
  source_pts_origin: RationalTime,
  legacy_display_start_sec: S.opt(S.str),
  rounding_residual_vs_legacy: S.opt(Residual),
  pts_conversion_mode: PtsConversionMode,
});
export type OriginBinding = Infer<typeof OriginBinding>;

export const Sequence = S.obj({
  sequence_id: S.str,
  name: S.str,
  kind: SequenceKind,
  width: S.u32,
  height: S.u32,
  aspect_ratio: S.str,
  fps: Fps,
  audio_sample_rate: S.u32,
  color_space: S.str,
  target_duration: RationalTime,
  origin_binding: S.opt(OriginBinding),
  template_version: S.opt(S.str),
  output_policy: OutputPolicy,
});
export type Sequence = Infer<typeof Sequence>;

export const VfrPtsEntry = S.obj({
  pts: RationalTime,
  frame_index: S.i64,
});
export type VfrPtsEntry = Infer<typeof VfrPtsEntry>;

export const MediaAsset = S.obj({
  asset_id: S.str,
  rel_path: S.str,
  content_sha256: S.str,
  media_kind: MediaKind,
  role: AssetRole,
  sub_role: S.opt(S.str),
  source_part_id: S.opt(S.str),
  pool_status: PoolStatus,
  quarantine_reason: S.opt(QuarantineReason),
  stream_timebase: S.u32,
  source_start: RationalTime,
  duration: RationalTime,
  embedded_audio_present: S.bool,
  proxy_map_ref: S.opt(S.str),
  vfr_pts_map: S.opt(S.arr(VfrPtsEntry)),
  status: AssetStatus,
  rights_note: S.str,
});
export type MediaAsset = Infer<typeof MediaAsset>;

export const Track = S.obj({
  track_id: S.str,
  kind: TrackKind,
  order: S.u32,
  magnetic_mode: S.bool,
  muted: S.bool,
  solo: S.withDefault(S.bool, false),
  export_enabled: S.bool,
});
export type Track = Infer<typeof Track>;

export const Crop = S.obj({
  top_micro: S.i64,
  right_micro: S.i64,
  bottom_micro: S.i64,
  left_micro: S.i64,
});
export type Crop = Infer<typeof Crop>;

export const Keyframe = S.obj({
  time: RationalTime,
  property: KeyframeProperty,
  value_micro: S.i64,
});
export type Keyframe = Infer<typeof Keyframe>;

export const Transform = S.obj({
  x_micro: S.i64,
  y_micro: S.i64,
  scale_x_micro: S.i64,
  scale_y_micro: S.i64,
  crop: Crop,
  opacity_micro: S.i64,
  keyframes: S.arr(Keyframe),
});
export type Transform = Infer<typeof Transform>;

export const TimeRange = S.obj({
  start: RationalTime,
  end: RationalTime,
});
export type TimeRange = Infer<typeof TimeRange>;

export const AudioLink = S.obj({
  linked_audio_clip_id: S.opt(S.str),
  gain_milli_db: S.i64,
  muted: S.bool,
  l_cut_offset: RationalTime,
  audio_tail_range: S.opt(TimeRange),
});
export type AudioLink = Infer<typeof AudioLink>;

export const SyncParent = S.obj({
  parent_clip_id: S.opt(S.str),
  offset: RationalTime,
});
export type SyncParent = Infer<typeof SyncParent>;

export const Transition = S.obj({
  kind: TransitionKind,
  duration: RationalTime,
  spans_adjacent_frames: S.u32,
  approved: S.bool,
});
export type Transition = Infer<typeof Transition>;

export const SpeedRamp = S.obj({
  kind: SpeedRampKind,
  tl_range: TimeRange,
});
export type SpeedRamp = Infer<typeof SpeedRamp>;

export const ClipOrigin = S.obj({
  created_by: CreatedBy,
  created_at_rev: S.i64,
  split_from_clip_id: S.opt(S.str),
});
export type ClipOrigin = Infer<typeof ClipOrigin>;

export const Speed = S.obj({
  num: S.i64,
  den: S.u32,
});
export type Speed = Infer<typeof Speed>;

export const Clip = S.obj({
  clip_id: S.str,
  track_id: S.str,
  asset_id: S.str,
  role_hint: S.opt(AssetRole),
  sub_role_hint: S.opt(S.str),
  src_range: TimeRange,
  tl_range: TimeRange,
  speed: Speed,
  speed_approved: S.bool,
  freeze_pad_frames: S.u32,
  freeze_pad_approved: S.bool,
  enabled: S.withDefault(S.bool, true),
  transform: Transform,
  audio_link: AudioLink,
  sync_parent: SyncParent,
  transition_in: S.opt(Transition),
  transition_out: S.opt(Transition),
  speed_ramp: S.opt(SpeedRamp),
  origin: ClipOrigin,
});
export type Clip = Infer<typeof Clip>;

export const TextClipPosition = S.enum([
  'top_left', 'top_center', 'top_right',
  'middle_left', 'middle_center', 'middle_right',
  'bottom_left', 'bottom_center', 'bottom_right',
] as const);
export type TextClipPosition = Infer<typeof TextClipPosition>;

export const TextClipStyle = S.obj({
  preset: S.withDefault(S.str, 'subtitle'),
  font_family: S.withDefault(S.str, 'AppleSDGothicNeo'),
  font_size_px: S.withDefault(S.u32, 48),
  color: S.withDefault(S.str, '#ffffff'),
  position: S.withDefault(TextClipPosition, 'bottom_center'),
  background_color: S.withDefault(S.str, '#000000'),
  background_alpha: S.withDefault(S.u32, 176),
  outline_color: S.withDefault(S.str, '#000000'),
  outline_width_px: S.withDefault(S.u32, 2),
});
export type TextClipStyle = Infer<typeof TextClipStyle>;

export const Subtitle = S.obj({
  subtitle_id: S.str,
  track_id: S.str,
  tl_range: TimeRange,
  text: S.str,
  language: S.str,
  font_sha256: S.opt(S.str),
  style: S.optOmit(TextClipStyle),
});
export type Subtitle = Infer<typeof Subtitle>;

export const Beat = S.obj({
  beat_id: S.str,
  kind: BeatKind,
  time: RationalTime,
  bar_index: S.opt(S.i64),
  beat_in_bar: S.opt(S.i64),
  is_downbeat: S.opt(S.bool),
  cut_intent: S.bool,
  source: MarkerSource,
  human_verified: S.bool,
});
export type Beat = Infer<typeof Beat>;

export const SongSection = S.obj({
  section_id: S.str,
  label: S.str,
  tl_range: TimeRange,
  evidence_source: S.str,
});
export type SongSection = Infer<typeof SongSection>;

export const VocalSyncAnchor = S.obj({
  anchor_id: S.str,
  asset_id: S.str,
  src_time: RationalTime,
  song_time: RationalTime,
  phoneme_or_lyric: S.str,
  quality_tolerance_frames: S.u32,
  verified_by: VerifiedBy,
  verification_note: S.str,
});
export type VocalSyncAnchor = Infer<typeof VocalSyncAnchor>;

export const DialogueSegment = S.obj({
  segment_id: S.str,
  speaker_id: S.str,
  tl_range: TimeRange,
});
export type DialogueSegment = Infer<typeof DialogueSegment>;

export const DialoguePause = S.obj({
  pause_id: S.str,
  tl_range: TimeRange,
  min_frames: S.u32,
});
export type DialoguePause = Infer<typeof DialoguePause>;

export const ReversalPoint = S.obj({
  point_id: S.str,
  first_frame_time: RationalTime,
});
export type ReversalPoint = Infer<typeof ReversalPoint>;

export const Markers = S.obj({
  beat_grid_status: BeatGridStatus,
  beats: S.arr(Beat),
  song_sections: S.arr(SongSection),
  vocal_sync_anchors: S.arr(VocalSyncAnchor),
  dialogue_segments: S.arr(DialogueSegment),
  dialogue_pauses: S.arr(DialoguePause),
  reversal_points: S.arr(ReversalPoint),
});
export type Markers = Infer<typeof Markers>;

export const UserMarkerKind = S.enum(['point', 'range'] as const);
export type UserMarkerKind = Infer<typeof UserMarkerKind>;

export const UserMarker = S.obj({
  marker_id: S.str,
  kind: UserMarkerKind,
  start_frame: S.i64,
  end_frame: S.i64,
  name: S.str,
  color: S.str,
  source: S.str,
});
export type UserMarker = Infer<typeof UserMarker>;

export const MarkerLayer = S.obj({
  schema_version: S.i64,
  render_include: S.bool,
  markers: S.arr(UserMarker),
});
export type MarkerLayer = Infer<typeof MarkerLayer>;

const DEFAULT_MARKER_LAYER: MarkerLayer = { schema_version: 1n, render_include: false, markers: [] };

export const SegmentTag = S.obj({
  tag_id: S.str,
  asset_id: S.str,
  src_range: TimeRange,
  tier: TagTier,
  role: AssetRole,
  sub_role: S.opt(S.str),
  usability: Usability,
  unusable_reason: S.opt(QuarantineReason),
  category: S.str,
  value: S.str,
  evidence_time: RationalTime,
  confidence_ppm: S.i64,
  human_verified: S.bool,
});
export type SegmentTag = Infer<typeof SegmentTag>;

export const LockScope = S.obj({
  track_ids: S.arr(S.str),
  clip_ids: S.arr(S.str),
  tl_range: TimeRange,
  edge_times: S.arr(RationalTime),
});
export type LockScope = Infer<typeof LockScope>;

export const RelativeAnchor = S.obj({
  kind: RelativeAnchorKind,
  ref_id: S.str,
  min_gap_frames: S.u32,
});
export type RelativeAnchor = Infer<typeof RelativeAnchor>;

export const LockConstraints = S.obj({
  sync_policy: S.opt(SyncPolicy),
  anchor_ids: S.arr(S.str),
  tolerance_frames: S.u32,
  allow_speed_change: S.bool,
  allow_ripple_shift: S.bool,
  guard_adjacent_transition: S.bool,
  guard_audio_overlap: S.bool,
  guard_speed_ramp: S.bool,
  preserve_clip_id: S.bool,
  relative_anchor: S.opt(RelativeAnchor),
});
export type LockConstraints = Infer<typeof LockConstraints>;

export const LockEntry = S.obj({
  lock_id: S.str,
  lock_code: LockCode,
  lock_type: LockType,
  strength: LockStrength,
  scope: LockScope,
  constraints: LockConstraints,
  created_at_rev: S.i64,
  created_by: S.str,
  reason: S.str,
});
export type LockEntry = Infer<typeof LockEntry>;

export const ProtectedEntry = S.obj({
  lock_id: S.str,
  since_rev: S.i64,
  origin_case: S.str,
  strength: LockStrength,
  frame_fingerprint: S.str,
});
export type ProtectedEntry = Infer<typeof ProtectedEntry>;

export const CumulativeProtectedSet = S.obj({
  as_of_rev: S.i64,
  protected_lock_id_set: S.arr(S.str),
  entries: S.arr(ProtectedEntry),
});
export type CumulativeProtectedSet = Infer<typeof CumulativeProtectedSet>;

export const TimelineState = S.obj({
  sequence: Sequence,
  tracks: S.arr(Track),
  clips: S.arr(Clip),
  subtitles: S.arr(Subtitle),
  markers: Markers,
});
export type TimelineState = Infer<typeof TimelineState>;

export const Project = S.obj({
  schema_version: S.str,
  project_id: S.str,
  current_rev: S.i64,
  audit_seq: S.i64,
  active_branch_id: S.opt(S.str),
  assets: S.arr(MediaAsset),
  segment_tags: S.arr(SegmentTag),
  timeline: TimelineState,
  lock_table: S.arr(LockEntry),
  cumulative_protected_set: CumulativeProtectedSet,
  marker_layer: S.withDefault(MarkerLayer, DEFAULT_MARKER_LAYER),
});
export type Project = Infer<typeof Project>;

export const EditIntent = S.obj({
  intent_id: S.str,
  case_id: S.str,
  base_rev: S.i64,
  target_tracks: S.arr(S.str),
  allowed_ranges: S.arr(TimeRange),
  allowed_properties: S.arr(S.str),
  respected_locks: S.arr(S.str),
  prompt_summary: S.str,
  ruleset_version: S.str,
  requested_by: S.str,
});
export type EditIntent = Infer<typeof EditIntent>;

export const EditOp = S.obj({
  op_id: S.str,
  op_type: OpType,
  target_clip_id: S.str,
  split_time: S.opt(RationalTime),
  resulting_clip_ids: S.arr(S.str),
  new_clip_id: S.opt(S.str),
  new_asset_id: S.opt(S.str),
  new_src_range: S.opt(TimeRange),
  new_speed: S.opt(Speed),
  new_audio_muted: S.opt(S.bool),
  reason: S.str,
});
export type EditOp = Infer<typeof EditOp>;

export const AutoLock = S.obj({
  lock_id: S.str,
  lock_code: LockCode,
  lock_type: LockType,
  strength: LockStrength,
  tl_range: TimeRange,
  guard_adjacent_transition: S.bool,
  guard_audio_overlap: S.bool,
  guard_speed_ramp: S.bool,
});
export type AutoLock = Infer<typeof AutoLock>;

export const Dependency = S.obj({
  kind: DependencyKind,
  at_time: RationalTime,
  detail: S.str,
});
export type Dependency = Infer<typeof Dependency>;

export const ReviewBundle = S.obj({
  bundle_id: S.str,
  tl_range: TimeRange,
  requires_split_at: S.arr(RationalTime),
  cross_boundary_dependencies: S.arr(Dependency),
  new_short_fragments_le_3f: S.arr(TimeRange),
  ops: S.arr(EditOp),
  auto_locks_on_accept: S.arr(AutoLock),
  dependencies: S.arr(Dependency),
  decision: Decision,
});
export type ReviewBundle = Infer<typeof ReviewBundle>;

export const RejectionEntry = S.obj({
  bundle_id: S.str,
  rejected_at_rev: S.i64,
  reason: S.str,
});
export type RejectionEntry = Infer<typeof RejectionEntry>;

export const CandidateBranch = S.obj({
  branch_id: S.str,
  intent_id: S.str,
  parent_rev: S.i64,
  hypothesis_label: S.str,
  status: BranchStatus,
  available_for_redo: S.bool,
  bundles: S.arr(ReviewBundle),
  rejection_log: S.arr(RejectionEntry),
});
export type CandidateBranch = Infer<typeof CandidateBranch>;

export const ApplyRequest = S.obj({
  request_id: S.str,
  idempotency_key: S.str,
  project_id: S.str,
  intent_id: S.str,
  base_rev: S.i64,
  branch_id: S.str,
  selected_bundle_ids: S.arr(S.str),
  explicit_flash_confirm_ranges: S.arr(TimeRange),
  payload_hash: S.str,
  approval_source: ApprovalSource,
});
export type ApplyRequest = Infer<typeof ApplyRequest>;

export const UndoOp = S.obj({
  target: UndoTarget,
  op: UndoOpKind,
  target_id: S.str,
  prior_hash: S.opt(S.str),
});
export type UndoOp = Infer<typeof UndoOp>;

export const UndoPayload = S.obj({
  prev_timeline_delta: S.arr(UndoOp),
  prev_lock_table_delta: S.arr(UndoOp),
  prev_cumulative_protected_delta: S.arr(UndoOp),
});
export type UndoPayload = Infer<typeof UndoPayload>;

export const RevisionRecord = S.obj({
  audit_seq: S.i64,
  rev: S.i64,
  parent_rev: S.i64,
  restored_target_rev: S.opt(S.i64),
  action_kind: ActionKind,
  source_branch_id: S.opt(S.str),
  applied_bundle_ids: S.arr(S.str),
  directly_edited_lock_ids: S.arr(S.str),
  undo_payload: UndoPayload,
  prev_active_branch_id: S.opt(S.str),
  state_hash: S.str,
  frame_map_hash: S.str,
  attempt_id: S.opt(S.str),
});
export type RevisionRecord = Infer<typeof RevisionRecord>;

export const SnapshotMeta = S.obj({
  snapshot_audit_seq: S.i64,
  snapshot_rev: S.i64,
  active_branch_id: S.opt(S.str),
  state_hash: S.str,
  frame_map_hash: S.str,
});
export type SnapshotMeta = Infer<typeof SnapshotMeta>;

export const FirstMismatch = S.obj({
  at_time: RationalTime,
  track_id: S.str,
  attribute: S.str,
  expected: S.str,
  actual: S.str,
});
export type FirstMismatch = Infer<typeof FirstMismatch>;

export const StopLineTriggers = S.obj({
  master_audio_corrupted: S.i64,
  lock_breach: S.i64,
  unintended_change: S.i64,
  undo_failure: S.i64,
});
export type StopLineTriggers = Infer<typeof StopLineTriggers>;

export const UxRecoveryCheck = S.obj({
  approval_count: S.i64,
  focus_restored_to_timeline: S.bool,
  selection_and_playhead_restored: S.bool,
  post_close_b_trim_undo_ok: S.bool,
  ime_composing_keys_isolated: S.bool,
});
export type UxRecoveryCheck = Infer<typeof UxRecoveryCheck>;

export const Verdicts = S.obj({
  astra_verdict: S.opt(S.str),
  neon_independent_verdict: S.opt(S.str),
});
export type Verdicts = Infer<typeof Verdicts>;

export const StageTime = S.obj({
  stage_id: S.str,
  human_active_ms: S.opt(S.i64),
  elapsed_total_ms: S.opt(S.i64),
  existing_ai_ms: S.opt(S.i64),
});
export type StageTime = Infer<typeof StageTime>;

export const SavingEntry = S.obj({
  column: S.str,
  baseline_method_id: S.opt(MethodId),
  saving_permille: S.opt(S.i64),
  status: SavingStatus,
});
export type SavingEntry = Infer<typeof SavingEntry>;

export const TimeRecord = S.obj({
  time_record_ref: S.str,
  stages: S.arr(StageTime),
  saving_calculations: S.arr(SavingEntry),
});
export type TimeRecord = Infer<typeof TimeRecord>;

export const AttemptRecord = S.obj({
  attempt_id: S.str,
  song_id: S.str,
  split_role: SplitRole,
  method_id: MethodId,
  run_order: S.u32,
  case_id: S.str,
  variant_id: S.str,
  is_injected_fault_test: S.bool,
  base_rev: S.i64,
  resulting_rev: S.opt(S.i64),
  pre_snapshot_ref: S.opt(S.str),
  post_snapshot_ref: S.opt(S.str),
  expected_summary: S.str,
  actual_summary: S.str,
  first_mismatch: S.opt(FirstMismatch),
  outcome: Outcome,
  stop_line_triggers: StopLineTriggers,
  blocked_success_count: S.i64,
  ux_recovery_check: UxRecoveryCheck,
  verdicts: Verdicts,
  time_record: S.opt(TimeRecord),
  blind_review_ref: S.opt(S.str),
});
export type AttemptRecord = Infer<typeof AttemptRecord>;

export const DiffOp = S.obj({
  op_kind: DiffOpKind,
  track_id: S.str,
  tl_range: TimeRange,
  before_clip_ids: S.arr(S.str),
  after_clip_ids: S.arr(S.str),
  boundaries_removed: S.arr(RationalTime),
  boundaries_added: S.arr(RationalTime),
  frame_equivalence_preserved: S.bool,
  within_allowed_ranges: S.bool,
});
export type DiffOp = Infer<typeof DiffOp>;

export const InvariantsCheck = S.obj({
  outside_allowed_range_frame_diffs: S.i64,
  cumulative_lock_violations: S.i64,
  locked_clip_id_changes: S.i64,
  gap_frames_introduced: S.i64,
  overlap_frames_introduced: S.i64,
  freeze_pad_frames_introduced: S.i64,
  reverse_ripple_events: S.i64,
  duration_delta_frames: S.i64,
  unapproved_speed_changes: S.i64,
  unconfirmed_new_flash_frames_detected: S.i64,
  unusable_take_selected: S.i64,
  embedded_video_audio_unmuted: S.i64,
  guide_audio_export_leaks: S.i64,
  master_audio_integrity_equal: S.bool,
  all_tracks_outside_allowed_hash_equal: S.bool,
});
export type InvariantsCheck = Infer<typeof InvariantsCheck>;

export const QualityGateCheck = S.obj({
  vocal_anchors_within_2f_count: S.opt(S.i64),
  designated_beats_within_1f_permille: S.opt(S.i64),
});
export type QualityGateCheck = Infer<typeof QualityGateCheck>;

export const DiffReport = S.obj({
  from_rev: S.i64,
  to_rev: S.i64,
  allowed_ranges: S.arr(TimeRange),
  first_mismatch: S.opt(FirstMismatch),
  diff_ops: S.arr(DiffOp),
  invariants_check: InvariantsCheck,
  quality_gate_check: QualityGateCheck,
});
export type DiffReport = Infer<typeof DiffReport>;

export const ConflictDiagnostic = S.obj({
  primary_code: ConflictCode,
  secondary_codes: S.arr(ConflictCode),
  signed_drift_frames: S.opt(S.i64),
});
export type ConflictDiagnostic = Infer<typeof ConflictDiagnostic>;

export const DiagnosticDetail = S.obj({
  at_time: S.opt(RationalTime),
  boundary_time: S.opt(RationalTime),
  violated_lock_ids: S.arr(S.str),
  affected_ranges: S.arr(TimeRange),
  asset_id: S.opt(S.str),
  anchor_id: S.opt(S.str),
  sync_policy: S.opt(SyncPolicy),
  shortage_frames: S.opt(S.i64),
  shift_frames: S.opt(S.i64),
  first_displaced_lock_boundary: S.opt(RationalTime),
  suggested_resolutions: S.arr(S.str),
});
export type DiagnosticDetail = Infer<typeof DiagnosticDetail>;

export const DiagnosticEnvelope = S.obj({
  diagnostic: ConflictDiagnostic,
  detail: DiagnosticDetail,
});
export type DiagnosticEnvelope = Infer<typeof DiagnosticEnvelope>;

export const RecipeAsset = S.obj({
  asset_id: S.str,
  content_sha256: S.str,
});
export type RecipeAsset = Infer<typeof RecipeAsset>;

export const RecipeFont = S.obj({
  font_id: S.str,
  path: S.str,
  sha256: S.str,
});
export type RecipeFont = Infer<typeof RecipeFont>;

export const RecipeBoundary = S.obj({
  track_id: S.str,
  clip_id: S.str,
  tl_start_frame: S.i64,
  tl_end_frame: S.i64,
  src_start_unit: S.i64,
  tl_start_sample: S.i64,
  tl_end_sample: S.i64,
});
export type RecipeBoundary = Infer<typeof RecipeBoundary>;

export const MixNode = S.obj({
  node_id: S.str,
  track_id: S.str,
  gain_milli_db: S.i64,
  export_enabled: S.bool,
});
export type MixNode = Infer<typeof MixNode>;

export const ToolVersion = S.obj({
  tool: S.str,
  version: S.str,
});
export type ToolVersion = Infer<typeof ToolVersion>;

export const BlindNormalization = S.obj({
  target_width: S.u32,
  target_height: S.u32,
  fit_mode: FitMode,
});
export type BlindNormalization = Infer<typeof BlindNormalization>;

export const RenderRecipe = S.obj({
  project_id: S.str,
  confirmed_rev: S.i64,
  assets: S.arr(RecipeAsset),
  fonts: S.arr(RecipeFont),
  boundaries: S.arr(RecipeBoundary),
  effect_order: S.arr(S.str),
  color_transform: S.str,
  mix_graph: S.arr(MixNode),
  tool_versions: S.arr(ToolVersion),
  blind_normalization: S.opt(BlindNormalization),
  recipe_hash: S.str,
});
export type RenderRecipe = Infer<typeof RenderRecipe>;

export const SectionRoleRule = S.obj({
  rule_id: S.str,
  section_role: S.str,
  clip_role: AssetRole,
  relative_length: Fraction,
  alignment: S.str,
  protection_policy_template: S.str,
  style: S.str,
});
export type SectionRoleRule = Infer<typeof SectionRoleRule>;

export const HypothesisPreset = S.obj({
  preset_id: S.str,
  label: S.str,
  rule_ids: S.arr(S.str),
});
export type HypothesisPreset = Infer<typeof HypothesisPreset>;

export const MontageRuleset = S.obj({
  ruleset_id: S.str,
  version: S.str,
  section_role_rules: S.arr(SectionRoleRule),
  hypothesis_presets: S.arr(HypothesisPreset),
  forbidden_conditions: S.arr(S.str),
  fallback_order: S.arr(S.str),
});
export type MontageRuleset = Infer<typeof MontageRuleset>;

export const EditHistory = S.obj({
  edit_intent: EditIntent,
  candidate_branch: CandidateBranch,
  apply_request: ApplyRequest,
  revision_record: RevisionRecord,
  snapshot_meta: SnapshotMeta,
  attempt_record: AttemptRecord,
  diff_report: DiffReport,
});
export type EditHistory = Infer<typeof EditHistory>;

// ---------------------------------------------------------------- documents

export const SCHEMA_VERSION = 'montacut-ir/0.2.1';

/** Exchange document kinds, one schema each (see fixtures/synthetic/exchange/manifest.json). */
export const DocumentSchemas = {
  project: Project,
  edit_history: EditHistory,
  diagnostics: S.arr(DiagnosticEnvelope),
  recipe: RenderRecipe,
  ruleset: MontageRuleset,
} as const;

export type DocumentKind = keyof typeof DocumentSchemas;
