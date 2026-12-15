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
  origin: {
    created_by: string;
    created_at_rev: number;
    split_from_clip_id: string | null;
  };
}

export interface JsonSubtitle {
  subtitle_id: string;
  track_id: string;
  tl_range: JsonTimeRange;
  text: string;
  language: string;
  font_sha256: string | null;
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
}

export interface SessionViewState {
  playhead: JsonRationalTime;
  in_point: JsonRationalTime | null;
  out_point: JsonRationalTime | null;
  selected_clip_ids: string[];
  selected_track_id: string | null;
  snap_enabled: boolean;
  snap_tolerance_frames: number;
  playback_direction: 'Reverse' | 'Stop' | 'Forward';
  preview_branch_id: string | null;
  drag_preview: { clip_id: string | null; target_time: JsonRationalTime } | null;
  timeline_focus: boolean;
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
  }>;
  surface_mode: string;
  detached_visible: boolean;
  scrub_cache_enabled: boolean;
  keymap_raw: unknown;
  pending_human_checks: PendingHumanCheckItem[];
  u08_human_checks?: PendingHumanCheckItem[];
  u11_human_checks?: PendingHumanCheckItem[];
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
  phase: 'idle' | 'running' | 'done' | 'blocked' | 'failed';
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
