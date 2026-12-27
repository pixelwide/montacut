export interface JsonRationalTime {
  num: number;
  timebase: number;
  rate_den: number;
}

export interface JsonFps {
  num: number;
  den: number;
}

export interface JsonTimeRange {
  start: JsonRationalTime;
  end: JsonRationalTime;
}

export interface JsonTrack {
  track_id: string;
  kind: string;
  order: number;
  magnetic_mode: boolean;
  muted: boolean;
  solo: boolean;
  export_enabled: boolean;
}

export interface JsonCrop {
  top_micro: number;
  right_micro: number;
  bottom_micro: number;
  left_micro: number;
}

export interface JsonTransform {
  x_micro: number;
  y_micro: number;
  scale_x_micro: number;
  scale_y_micro: number;
  crop: JsonCrop;
  opacity_micro: number;
  keyframes: unknown[];
}

export interface JsonTransition {
  kind: 'dissolve' | 'wipe' | 'fade_in' | 'fade_out';
  duration: JsonRationalTime;
  spans_adjacent_frames: number;
  approved: boolean;
}

export interface SubtitleCheckMetrics {
  width: number;
  height: number;
  font_id: string;
  font_path: string;
  font_sha256: string;
  lines: string[];
  line_count: number;
  max_line_width_px: number;
  safe_width_px: number;
  box_x: number;
  box_y: number;
  box_w: number;
  box_h: number;
  clipped: boolean;
  out_of_safe_area: boolean;
  missing_glyph_count: number;
  missing_glyphs: string[];
}

export type EffectKind = 'video' | 'audio';

/** Non-destructive ordered effect layer persisted on a clip (video or audio). */
export interface EffectLayer {
  id: string;
  kind: EffectKind;
  type: string;
  enabled?: boolean;
  bypass?: boolean;
  params?: Record<string, unknown>;
}

export interface JsonClip {
  clip_id: string;
  track_id: string;
  asset_id: string;
  role_hint: string | null;
  sub_role_hint: string | null;
  src_range: JsonTimeRange;
  tl_range: JsonTimeRange;
  speed: { num: number; den: number };
  speed_approved: boolean;
  freeze_pad_frames: number;
  freeze_pad_approved: boolean;
  enabled?: boolean;
  transform?: JsonTransform;
  audio_link: {
    linked_audio_clip_id: string | null;
    gain_milli_db: number;
    muted: boolean;
    l_cut_offset: JsonRationalTime;
    audio_tail_range: JsonTimeRange | null;
  };
  sync_parent: {
    parent_clip_id: string | null;
    offset: JsonRationalTime;
  };
  transition_in?: JsonTransition | null;
  transition_out?: JsonTransition | null;
  /** Non-destructive effect stack persisted with the project. */
  effects?: EffectLayer[];
  origin: {
    created_by: string;
    created_at_rev: number;
    split_from_clip_id: string | null;
  };
}

export type JsonTextClipPosition =
  | 'top_left'
  | 'top_center'
  | 'top_right'
  | 'middle_left'
  | 'middle_center'
  | 'middle_right'
  | 'bottom_left'
  | 'bottom_center'
  | 'bottom_right';

export interface JsonTextClipStyle {
  preset: string;
  font_family: string;
  font_size_px: number;
  color: string;
  position: JsonTextClipPosition;
  background_color: string;
  background_alpha: number;
  outline_color: string;
  outline_width_px: number;
}

export interface JsonSubtitle {
  subtitle_id: string;
  track_id: string;
  tl_range: JsonTimeRange;
  text: string;
  language: string;
  font_sha256: string | null;
  style?: JsonTextClipStyle | null;
}

export interface JsonBeat {
  beat_id: string;
  kind: 'downbeat_grid' | 'choreo_cue' | 'part_boundary';
  time: JsonRationalTime;
  bar_index: number | null;
  beat_in_bar: number | null;
  is_downbeat: boolean | null;
  cut_intent: boolean;
  source: 'manual' | 'auto' | 'document_cue';
  human_verified: boolean;
}

export interface BeatEnergyCurvePoint {
  frame: number;
  time_sec: number;
  energy: number;
  energy_milli: number;
}

export interface DetectedBeatDto {
  beat_id: string;
  frame: number;
  time_sec: number;
  bar_index: number;
  beat_in_bar: number;
  is_downbeat: boolean;
  strength: number;
  energy: number;
}

export interface BeatEnergyStatsDto {
  min: number;
  max: number;
  mean: number;
  low_ratio: number;
  high_ratio: number;
}

export interface BeatAnalysisResp {
  asset_id: string;
  algorithm: string;
  sample_rate: number;
  duration_sec: number;
  fps_num: number;
  fps_den: number;
  bpm: number;
  bpm_confidence: number;
  beats_per_bar: number;
  beat_count: number;
  downbeat_count: number;
  weak_count: number;
  decode_ms: number;
  analysis_ms: number;
  total_ms: number;
  beats: DetectedBeatDto[];
  energy_curve: BeatEnergyCurvePoint[];
  energy_stats: BeatEnergyStatsDto;
}

export interface BeatCutPlanEntryDto {
  frame: number;
  time_sec: number;
  beat_index: number;
  beat_id: string;
  is_downbeat: boolean;
  energy: number;
  target_duration_sec: number;
  reason: string;
}

export interface BeatCutPlanDto {
  beat_sync: boolean;
  energy_strength: number;
  min_clip_sec: number;
  max_clip_sec: number;
  base_clip_sec: number;
  total_cuts: number;
  avg_cut_sec: number;
  min_cut_sec: number;
  max_cut_sec: number;
  cuts: BeatCutPlanEntryDto[];
  energy_curve: BeatEnergyCurvePoint[];
}

export interface MultiMouseActionDto {
  id: string;
  kind: string;
  label: string;
  clip_id?: string | null;
  clip_ids?: string[];
  scope?: string;
  at_ms?: number;
  duration_ms?: number;
}

export interface MultiMousePlanDto {
  enabled: boolean;
  speed: number;
  cursor_count: number;
  show_trail?: boolean;
  actions: MultiMouseActionDto[];
}

export interface BeatEditHttpResp {
  ok: boolean;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
  applied: string[];
  analysis: BeatAnalysisResp | null;
  plan: BeatCutPlanDto | null;
  markers_added: number;
  markers_removed: number;
  new_clip_ids: string[];
  multi_mouse?: MultiMousePlanDto | null;
}

export interface VisualizerBandSharesDto {
  low: number;
  mid: number;
  high: number;
}

export interface VisualizerAnalysisResp {
  asset_id: string;
  algorithm: string;
  sample_rate: number;
  fft_size: number;
  hop_samples: number;
  hop_sec: number;
  duration_sec: number;
  frame_count: number;
  bar_count: number;
  bpm: number;
  beat_count: number;
  beats: number[];
  energy_curve: number[];
  shares: VisualizerBandSharesDto;
  decode_ms: number;
  analysis_ms: number;
  total_ms: number;
}

export interface VisualizerRenderResp {
  ok: boolean;
  source_asset_id: string;
  new_asset_id: string | null;
  clip_id: string | null;
  track_id: string | null;
  rel_path: string;
  out_path: string;
  webm_sha256: string;
  webm_bytes: number;
  width: number;
  height: number;
  fps: number;
  frame_count: number;
  duration_sec: number;
  timeline_start_frame: number;
  audio_start_sec: number;
  style: string;
  bar_count: number;
  bpm: number;
  beat_count: number;
  shares: VisualizerBandSharesDto;
  analysis_ms: number;
  render_ms: number;
  encode_ms: number;
  total_ms: number;
  applied: string[];
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
}

export interface JsonSongSection {
  section_id: string;
  label: string;
  tl_range: JsonTimeRange;
  evidence_source: string;
}

export interface JsonVocalSyncAnchor {
  anchor_id: string;
  asset_id: string;
  src_time: JsonRationalTime;
  song_time: JsonRationalTime;
  confidence_ppm: number;
  verified_by: 'auto' | 'human';
}

export interface JsonDialoguePause {
  pause_id: string;
  tl_range: JsonTimeRange;
}

export interface JsonReversalPoint {
  point_id: string;
  first_frame_time: JsonRationalTime;
}

export interface JsonMediaAsset {
  asset_id: string;
  rel_path: string;
  content_sha256: string;
  media_kind: 'video' | 'audio' | 'image' | 'subtitle';
  role: string;
  sub_role: string | null;
  source_part_id: string | null;
  pool_status: 'active_valid' | 'unusable_quarantined' | 'reserve_unselected' | 'reference_isolated';
  quarantine_reason: string | null;
  stream_timebase: number;
  source_start: JsonRationalTime;
  duration: JsonRationalTime;
  embedded_audio_present: boolean;
  proxy_map_ref: string | null;
  status: 'online' | 'verifying' | 'offline' | 'hash_mismatch';
  rights_note: string;
}

/** Asset-level media pool preview metadata shared by GUI and API. */
export interface AssetPreviewInfo {
  asset_id: string;
  media_kind: 'video' | 'audio' | 'image' | 'subtitle';
  rel_path: string;
  preview_url: string;
  thumbnail_url: string;
  width: number | null;
  height: number | null;
  duration_seconds: number;
  duration_frames: number;
  fps_num: number;
  fps_den: number;
  has_audio: boolean;
  audio_channels: number | null;
  audio_sample_rate: number | null;
  stream_timebase: number;
  thumbnail_cached: boolean;
}

export interface JsonLockEntry {
  lock_id: string;
  lock_code: 'LOCK-01' | 'LOCK-02' | 'LOCK-03' | 'LOCK-04' | 'LOCK-05';
  lock_type: string;
  strength: 'AI_GUARD' | 'HARD_LOCK';
  scope: {
    track_ids: string[];
    clip_ids: string[];
    tl_range: JsonTimeRange;
    edge_times: JsonRationalTime[];
  };
  constraints: {
    sync_policy: 'PINNED_FIXED_0F' | 'SYNC_TEST_OR_NEW_PICK' | null;
    anchor_ids: string[];
    tolerance_frames: number;
    allow_speed_change: boolean;
    allow_ripple_shift: boolean;
    guard_adjacent_transition: boolean;
    guard_audio_overlap: boolean;
    guard_speed_ramp: boolean;
    preserve_clip_id: boolean;
  };
  created_at_rev: number;
  created_by: string;
  reason: string;
}

export interface JsonProject {
  schema_version: string;
  project_id: string;
  current_rev: number;
  audit_seq: number;
  active_branch_id: string | null;
  assets: JsonMediaAsset[];
  segment_tags: unknown[];
  timeline: {
    sequence: {
      sequence_id: string;
      name: string;
      kind: 'mv' | 'shorts';
      width: number;
      height: number;
      aspect_ratio: string;
      fps: JsonFps;
      audio_sample_rate: number;
      color_space: string;
      target_duration: JsonRationalTime;
    };
    tracks: JsonTrack[];
    clips: JsonClip[];
    /** Overlap mode toggle: dragging clips over each other applies crossfade fade layers. */
    overlap_mode?: boolean;
    subtitles: JsonSubtitle[];
    markers: {
      beat_grid_status: string;
      beats: JsonBeat[];
      song_sections: JsonSongSection[];
      vocal_sync_anchors: JsonVocalSyncAnchor[];
      dialogue_segments: unknown[];
      dialogue_pauses: JsonDialoguePause[];
      reversal_points: JsonReversalPoint[];
    };
  };
  lock_table: JsonLockEntry[];
  cumulative_protected_set: {
    as_of_rev: number;
    protected_lock_id_set: string[];
    entries: Array<{
      lock_id: string;
      since_rev: number;
      origin_case: string;
      strength: 'AI_GUARD' | 'HARD_LOCK';
      frame_fingerprint: string;
    }>;
  };
  /** User-placed timeline markers (point/range), editor-only and never rendered. */
  marker_layer?: {
    schema_version: number;
    render_include: boolean;
    markers: Array<{
      marker_id: string;
      kind: 'point' | 'range';
      start_frame: number;
      end_frame: number;
      name: string;
      color: string;
      source: string;
    }>;
  };
}

export interface SessionViewState {
  playhead: JsonRationalTime;
  in_point: JsonRationalTime | null;
  out_point: JsonRationalTime | null;
  range_selection?: JsonTimeRange | null;
  selected_clip_ids: string[];
  selected_track_id: string | null;
  snap_enabled: boolean;
  snap_tolerance_frames: number;
  playback_direction: 'Reverse' | 'Stop' | 'Forward';
  preview_branch_id: string | null;
  drag_preview: { clip_id: string | null; target_time: JsonRationalTime } | null;
  timeline_focus: boolean;
  /** 미리보기 전/후 비교 분할 (미리보기 전용 · 프로젝트 해시에 영향 없음). */
  preview_split?: {
    mode: 'off' | 'left_right' | 'top_bottom';
    ratio: number;
  } | null;
}

export interface FourStateHashes {
  timeline_hash: string;
  lock_table_hash: string;
  cumulative_protected_set_hash: string;
  active_branch_id: string | null;
  state_hash: string;
  frame_map_hash: string;
}

export interface PreviewBranchSlot {
  slot: number;
  branch_id: string | null;
  label: string;
  read_only: boolean;
  status: string;
}

export interface DiagnosticEnvelope {
  diagnostic: {
    primary_code: string;
    secondary_codes: string[];
    signed_drift_frames: number | null;
  };
  detail: {
    at_time: JsonRationalTime | null;
    boundary_time: JsonRationalTime | null;
    violated_lock_ids: string[];
    affected_ranges: unknown[];
    asset_id: string | null;
    anchor_id: string | null;
    sync_policy: string | null;
    shortage_frames: number | null;
    shift_frames: number | null;
    first_displaced_lock_boundary: JsonRationalTime | null;
    suggested_resolutions: string[];
  };
}

export interface ImpactPlan {
  base_rev: number;
  base_state_hash: string;
  direct_clip_ids: string[];
  direct_subtitle_ids: string[];
  target_tracks: string[];
  affected_ranges: Array<[string, JsonTimeRange]>;
  linked_clip_ids: string[];
  sync_children_ids: string[];
  ripple_shifts: Array<{
    clip_id: string;
    track_id: string;
    old_range: JsonTimeRange;
    new_range: JsonTimeRange;
    shift_frames: number;
  }>;
  lock_impacts: Array<{
    lock_id: string;
    kind: string;
    overlap_range: JsonTimeRange | null;
  }>;
}

export interface CommandOutcome {
  Committed?: {
    rev: number;
    audit_seq: number;
    impact_plan: ImpactPlan;
    diff_report: unknown;
    warnings: DiagnosticEnvelope[];
  };
  ReviewPending?: {
    reason: string;
    impact_plan: ImpactPlan;
    diagnostics: DiagnosticEnvelope[];
    pending_anchors: string[];
    pending_flash_ranges: JsonTimeRange[];
  };
  Rejected?: {
    impact_plan: ImpactPlan;
    diagnostics: DiagnosticEnvelope[];
  };
}

export interface PreRenderStatusDto {
  ok: boolean;
  diagnostics: DiagnosticEnvelope[];
  note: string;
}

export interface PendingHumanCheckItem {
  id: string;
  title: string;
  status: string;
}

export interface BootstrapResp {
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  canvas: { width: number; height: number };
  fps_float: number;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  branch_slots: PreviewBranchSlot[];
  open_report: {
    active_generation: number;
    replayed_log_entries: number;
    fallback_used: boolean;
    warnings: string[];
    quarantined_files: unknown[];
  } | null;
  pre_render_gate: PreRenderStatusDto;
  media_scan: Array<{
    asset_id: string;
    rel_path: string;
    previous_status: string;
    new_status: string;
    warning?: string | null;
  }>;
  surface_mode: string;
  detached_visible: boolean;
  scrub_cache_enabled: boolean;
  keymap_raw: unknown;
  pending_human_checks: PendingHumanCheckItem[];
  u08_human_checks?: PendingHumanCheckItem[];
  u10_human_checks?: PendingHumanCheckItem[];
  u11_human_checks?: PendingHumanCheckItem[];
  u12_human_checks?: PendingHumanCheckItem[];
  review_state?: ReviewStateDto;
  render_status?: RenderJobStatusDto;
  autorun?: string;
  out_dir?: string;
  machine_tag?: string;
  cold_runs?: number;
  warm_runs?: number;
  measure_uncached_scrub?: boolean;
}

export interface ReopenReportDto {
  ok: boolean;
  store_dir: string;
  current_rev: number;
  state_hash: string;
  frame_map_hash: string;
  can_undo: boolean;
  can_redo: boolean;
  open_report: unknown;
}

export interface KeyPointerCaseResult {
  case_id: string;
  specimen: string;
  ok: boolean;
  keyboard_outcome_kind: string;
  pointer_outcome_kind: string;
  hashes_match: boolean;
  frame_map_match: boolean;
  undo_restored_match: boolean;
  key_state_hash: string;
  ptr_state_hash: string;
  key_frame_map_hash: string;
  ptr_frame_map_hash: string;
  detail: string;
}

export interface ParitySuiteReport {
  ok: boolean;
  cases: KeyPointerCaseResult[];
  dr01_presets_verified: string[];
  ux20: Array<{
    op_kind: string;
    iterations: number;
    missed_inputs: number;
    position_error_frames: number;
    drag_capture_residue: number;
    state_hash_preserved: boolean;
    ok: boolean;
  }>;
  ab_toggle_20: {
    iterations: number;
    rev_changes: number;
    state_hash_changes: number;
    playhead_drift_frames: number;
    selection_drift: number;
    focus_drift: number;
    ok: boolean;
  };
}

export interface EditOutcomeResp {
  outcome: CommandOutcome;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
  engine_core_ms: number;
  multi_mouse?: MultiMousePlanDto | null;
}

export interface SnapTarget {
  target_id: string;
  time: JsonRationalTime;
}

export type ToolMode = 'select' | 'razor';

export interface PreRenderDiagnosticDto {
  code: string;
  message: string;
  severity: string;
  clip_id: string | null;
  asset_id: string | null;
}

export interface CutSyncComparison {
  boundary_frame: number;
  prev_mean_abs_rgb_diff: number;
  next_mean_abs_rgb_diff: number;
  cross_prev_to_next_diff: number;
  cross_next_to_prev_diff: number;
  detected_offset_frames: number;
  aligned_0f: boolean;
}

export interface PreviewVsOutputReport {
  checked_boundaries: number;
  max_offset_frames: number;
  all_zero_frame_aligned: boolean;
  boundaries: CutSyncComparison[];
}

export interface LocalRenderRequest {
  compare_mode?: 'sw-bitexact' | 'hw-decode-exact';
  preset?: 'medium' | 'veryfast';
  out_dir?: string;
  dual_verify?: boolean;
  verify_replay?: boolean;
  compare_preview?: boolean;
  /** Output settings applied by the engine render (format/aspect/size/fps/bitrate). */
  export_settings?: {
    format: 'mp4' | 'mov' | 'gif';
    aspect: string;
    width: number;
    height: number;
    fps: number;
    bitrate_mbps: number;
  };
  /** Per-clip effect recipes (same JSON an AI caller sends to the API). */
  effect_recipes?: import('./effectPlan').EffectRecipe[];
  /** Optional timeline range export (half-open [start_frame, end_frame)). */
  range_start_frame?: number;
  range_end_frame?: number;
}

export interface LocalRenderResponse {
  ok: boolean;
  blocked: boolean;
  compare_mode: string;
  preset: string;
  out_dir: string;
  run_a_mp4: string;
  run_a_wav: string;
  run_b_mp4: string | null;
  run_b_wav: string | null;
  recipe_path: string;
  recipe_hash: string;
  mp4_sha256: string;
  wav_sha256: string;
  mp4_bytes_equal: boolean | null;
  wav_bytes_equal: boolean | null;
  decoded_video_framemd5_equal: boolean | null;
  decoded_audio_pcm_equal: boolean | null;
  master_pcm_max_abs_diff: number | null;
  nb_frames: number | null;
  wav_sample_count: number | null;
  replay_matches_run_a: boolean | null;
  preview_vs_output: PreviewVsOutputReport | null;
  verify_report: unknown;
  diagnostics: PreRenderDiagnosticDto[];
  elapsed_ms: number;
  error: string | null;
}

export interface RenderJobStatusDto {
  phase: 'idle' | 'running' | 'done' | 'blocked' | 'failed' | 'cancelled';
  started_ms: number;
  elapsed_ms: number;
  last_out_dir: string | null;
  last_error: string | null;
  last_response: LocalRenderResponse | null;
}

export interface U08ChorusE2eReport {
  ok: boolean;
  copy_root: string;
  cache_dir: string;
  out_dir: string;
  a01_file_count: number;
  a01_diff_count: number;
  a02_proxy_count: number;
  a02_sample_proxy_dims: [number, number] | null;
  a03_master_wav: string | null;
  a03_rejected_muted_master: boolean;
  edit_and_negatives: unknown;
  sw_render: LocalRenderResponse;
  hw_render: LocalRenderResponse;
  human_checks: PendingHumanCheckItem[];
}

// ---------------------------------------------------------------------------
// U10 Review + Solver + Recompare DTOs
// ---------------------------------------------------------------------------

export type ReviewDecision = 'undecided' | 'accept' | 'reject';
export type ReviewBranchStatus =
  | 'ready'
  | 'partially_applied'
  | 'applied'
  | 'available_for_redo'
  | 'stale'
  | 'rejected';

export interface ReviewDependencyDto {
  kind: 'transition' | 'audio_overlap' | 'speed_ramp' | 'keyframe_interpolation' | 'sync_parent';
  at_time: JsonRationalTime;
  detail: string;
}

export interface ReviewAutoLockDto {
  lock_id: string;
  lock_code: 'LOCK-01' | 'LOCK-02' | 'LOCK-03' | 'LOCK-04' | 'LOCK-05';
  lock_type: string;
  strength: 'AI_GUARD' | 'HARD_LOCK';
  tl_range: JsonTimeRange;
  guard_adjacent_transition: boolean;
  guard_audio_overlap: boolean;
  guard_speed_ramp: boolean;
}

export interface ReviewEditOpDto {
  op_id: string;
  op_type: 'SPLIT_CLIP' | 'REPLACE_CLIP' | 'TRIM_EDGE' | 'MOVE_CLIP' | 'DELETE_CLIP';
  target_clip_id: string;
  split_time: JsonRationalTime | null;
  resulting_clip_ids: string[];
  new_clip_id: string | null;
  new_asset_id: string | null;
  new_src_range: JsonTimeRange | null;
  new_speed: { ratio: { num: number; den: number } } | null;
  new_audio_muted: boolean | null;
  reason: string;
}

export interface ReviewBundleDto {
  bundle_id: string;
  tl_range: JsonTimeRange;
  requires_split_at: JsonRationalTime[];
  cross_boundary_dependencies: ReviewDependencyDto[];
  new_short_fragments_le_3f: JsonTimeRange[];
  ops: ReviewEditOpDto[];
  auto_locks_on_accept: ReviewAutoLockDto[];
  dependencies: ReviewDependencyDto[];
  decision: ReviewDecision;
}

export interface RejectionEntryDto {
  bundle_id: string;
  rejected_at_rev: number;
  reason: string;
}

export interface ReviewBranchDto {
  branch_id: string;
  intent_id: string;
  parent_rev: number;
  hypothesis_label: string;
  status: ReviewBranchStatus;
  stale: boolean;
  available_for_redo: boolean;
  bundles: ReviewBundleDto[];
  rejection_log: RejectionEntryDto[];
}

export interface EditIntentDto {
  intent_id: string;
  case_id: string;
  base_rev: number;
  target_tracks: string[];
  allowed_ranges: JsonTimeRange[];
  allowed_properties: string[];
  respected_locks: string[];
  prompt_summary: string;
  ruleset_version: string;
  requested_by: string;
}

export interface RulesetDiagnosticDto {
  rule_id: string;
  path: string;
  message: string;
}

export interface ExcludedSourceRecordDto {
  asset_id: string;
  tag_id: string | null;
  reason: string;
  detail: string;
}

export interface ManualAlternativeDto {
  action_code: string;
  description: string;
  target_ids: string[];
}

export interface RejectedCandidateTraceDto {
  candidate_id: string;
  hypothesis_id: string;
  slot_tl_range: JsonTimeRange;
  asset_id: string | null;
  conflict_code: string;
  violated_lock_ids: string[];
  shortage_frames: number | null;
  signed_drift_frames: number | null;
  reason: string;
}

export interface NoSolutionReportDto {
  project_mutated: boolean;
  original_state_hash: string;
  after_state_hash: string;
  primary_diagnostics: DiagnosticEnvelope[];
  excluded_candidates: RejectedCandidateTraceDto[];
  manual_alternatives: ManualAlternativeDto[];
}

export interface BranchQualityMetricsDto {
  label: string;
  feasible: boolean;
  lock_violation_count: number;
  infeasible_slots: number;
  vocal_anchors_total: number;
  vocal_anchors_within_2f: number;
  designated_beats_total: number;
  designated_beats_within_1f: number;
  unique_assets_used: number;
  total_cuts: number;
  consecutive_same_asset_repeats: number;
  shot_diversity_permille: number;
  frame_map_hash: string;
  failure_reasons: string[];
}

export interface BaselineComparisonReportDto {
  winner_summary: string;
  ai_beats_baseline: boolean;
  branch_a: BranchQualityMetricsDto | null;
  branch_b: BranchQualityMetricsDto | null;
  d_beat_role_only: BranchQualityMetricsDto;
}

export interface BranchVerificationSummaryDto {
  branch_id: string;
  hypothesis_label: string;
  frame_map_hash: string;
  state_hash_after: string;
  all_15_invariants_clean: boolean;
  individual_bundle_apply_ok: boolean;
  bundle_count: number;
  total_cuts: number;
  diff_report: ReviewDiffReportDto;
}

export interface SolverSummaryDto {
  intent_id: string;
  solver_version: string;
  outcome: 'feasible' | 'single_solution' | 'no_solution' | 'ruleset_lint_failed';
  canonical_sha256: string;
  beat_grid_unverified: boolean;
  planner_fallback_used: boolean;
  branch_ids: string[];
  single_solution_blockers: string[];
  branch_verifications: BranchVerificationSummaryDto[];
  excluded_sources: ExcludedSourceRecordDto[];
  ruleset_diagnostics: RulesetDiagnosticDto[];
  baseline_comparison: BaselineComparisonReportDto | null;
  no_solution: NoSolutionReportDto | null;
}

export interface ReviewStateDto {
  project_id: string;
  current_rev: number;
  audit_seq: number;
  active_branch_id: string | null;
  preview_branch_id: string | null;
  active_intent_id: string | null;
  active_intent: EditIntentDto | null;
  branches: ReviewBranchDto[];
  branch_slots: PreviewBranchSlot[];
  draft_selections: Record<string, string[]>;
  locks: JsonLockEntry[];
  solver_summary: SolverSummaryDto | null;
  preview_warning: string | null;
  u10_human_checks: PendingHumanCheckItem[];
}

export interface ReviewDiffReportDto {
  from_rev: number;
  to_rev: number;
  allowed_ranges: JsonTimeRange[];
  first_mismatch: unknown | null;
  diff_ops: Array<{
    op_kind: string;
    track_id: string;
    tl_range: JsonTimeRange;
    before_clip_ids: string[];
    after_clip_ids: string[];
    boundaries_removed: JsonRationalTime[];
    boundaries_added: JsonRationalTime[];
    frame_equivalence_preserved: boolean;
    within_allowed_ranges: boolean;
  }>;
  invariants_check: {
    outside_allowed_range_frame_diffs: number;
    cumulative_lock_violations: number;
    locked_clip_id_changes: number;
    gap_frames_introduced: number;
    overlap_frames_introduced: number;
    freeze_pad_frames_introduced: number;
    reverse_ripple_events: number;
    duration_delta_frames: number;
    unapproved_speed_changes: number;
    unconfirmed_new_flash_frames_detected: number;
    unusable_take_selected: number;
    embedded_video_audio_unmuted: number;
    guide_audio_export_leaks: number;
    master_audio_integrity_equal: boolean;
    all_tracks_outside_allowed_hash_equal: boolean;
  };
  quality_gate_check: {
    vocal_anchors_within_2f_count: number | null;
    designated_beats_within_1f_permille: number | null;
  };
}

export interface ReviewDiffResponse {
  ok: boolean;
  outcome_kind: 'Ready' | 'ReviewPending' | 'Rejected' | 'Empty' | 'Stale';
  branch_id: string;
  intent_id: string;
  base_rev: number;
  branch_parent_rev: number;
  stale: boolean;
  selected_bundle_ids: string[];
  payload_hash: string;
  impact_plan: ImpactPlan;
  diff_report: ReviewDiffReportDto | null;
  preview_diff_report_with_flash_confirmed: ReviewDiffReportDto | null;
  diagnostics: DiagnosticEnvelope[];
  warnings: DiagnosticEnvelope[];
  pending_reason: string | null;
  pending_anchors: string[];
  pending_flash_ranges: JsonTimeRange[];
}

export interface SolveReviewResponse {
  ok: boolean;
  outcome: SolverSummaryDto['outcome'];
  solver_summary: SolverSummaryDto;
  state: ReviewStateDto;
}

export interface ReviewApplyHttpResp {
  ok: boolean;
  outcome_kind: 'Committed' | 'ReviewPending' | 'Rejected';
  rev: number;
  audit_seq: number;
  state_hash: string;
  frame_map_hash: string;
  impact_plan: ImpactPlan;
  diff_report: ReviewDiffReportDto | null;
  diagnostics: DiagnosticEnvelope[];
  warnings: DiagnosticEnvelope[];
  pending_reason: string | null;
  pending_anchors: string[];
  pending_flash_ranges: JsonTimeRange[];
  conflict_code: string | null;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
  state: ReviewStateDto;
}


export interface RangeEffectAssignment {
  clip_id: string;
  style?: string;
  style_strength?: number;
  preset?: string;
  preset_strength?: number;
}

export interface RangeClipboardClip {
  asset_id: string;
  track_id: string;
  role_hint: string | null;
  src_range: JsonTimeRange;
  tl_duration: JsonRationalTime;
  relative_offset: JsonRationalTime;
  speed: { num: number; den: number };
  audio_gain_milli_db: number;
  audio_muted: boolean;
  opacity_micro: number;
}

export interface RangeEditResp {
  ok: boolean;
  project: JsonProject;
  view_state: SessionViewState;
  hashes: FourStateHashes;
  dirty: boolean;
  can_undo: boolean;
  can_redo: boolean;
  pre_render_gate: PreRenderStatusDto;
  applied: string[];
  clipboard: RangeClipboardClip[] | null;
  effect_recipes: RangeEffectAssignment[];
  export_range: { start_frame: number; end_frame: number; duration_frames: number } | null;
  multi_mouse?: MultiMousePlanDto | null;
}

export interface ProxySettingsDto {
  auto_generate: boolean;
  resolution: '1/2' | '1/4' | '960p' | '540p' | string;
  generate_timing: 'immediate' | 'idle' | 'manual' | string;
  cache_dir: string;
  cache_limit_mb: number;
}

export interface ProxyAssetStatusDto {
  asset_id: string;
  status: 'none' | 'pending' | 'generating' | 'done' | 'failed' | string;
  progress: number;
  error: string | null;
  width: number | null;
  height: number | null;
  proxy_rel_path: string | null;
}

export interface ProxyStatusResp {
  ok: boolean;
  settings: ProxySettingsDto;
  resolved_cache_root: string;
  playing: boolean;
  throttled: boolean;
  assets: ProxyAssetStatusDto[];
  queue: string[];
  summary: {
    total: number;
    ready: number;
    pending: number;
    generating: number;
    failed: number;
    cache_bytes: number;
    cache_files: number;
    cache_limit_bytes: number;
  };
}
