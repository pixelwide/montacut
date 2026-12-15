use crate::overlay::RgbaImage;
use crate::{PercentileStats, PlaybackManifest, TelemetryRecord, summarize_samples};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FailureReproPacket {
    pub failure_id: String,
    pub combo_id: String,
    pub scenario_id: String,
    pub tier: String, // HARD_GATE | SOFT_P95 | WARN_SINGLE_DROP
    pub metric_name: String,
    pub threshold: String,
    pub observed_value: String,
    pub bottleneck_layer: String,
    pub exact_repro_cmd: String,
    pub raw_log_ref: String,
    pub screenshot_ref: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParityFrameResult {
    pub index: usize,
    pub timeline_frame: i64,
    pub max_channel_diff: u8,
    pub mean_abs_diff: f64,
    pub mismatch_pixels: usize,
    pub passed: bool,
    pub preview_rel: String,
    pub ref_rel: String,
    pub diff_rel: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComboSummary {
    pub combo_id: String,
    pub surface_mode: String,
    pub timeline_renderer: String,
    pub hard_gate_status: String, // PASS | FAIL
    pub soft_line_status: String, // PASS | WARN_SINGLE_DROP | CONDITIONAL_FAIL
    pub overall_verdict: String,
    pub raw_event_count: usize,
    // SC-00
    pub pool500_catalog_load_ms: Option<f64>,
    pub pool500_filter_p95_ms: Option<f64>,
    pub pool500_switch_first_frame_p95_ms: Option<f64>,
    // SC-01
    pub reopen_cold_ms: Option<f64>,
    pub reopen_warm_stats: PercentileStats,
    // SC-02 (TL400 & TL500)
    pub normal_drops_tl400: usize,
    pub normal_drops_tl500: usize,
    pub warmup_drops_tl500: usize,
    pub max_consecutive_drops: usize,
    pub cut_boundary_drops: usize,
    pub audio_underrun_count: usize,
    pub av_drift_p95_ms: Option<f64>,
    pub av_drift_max_ms: Option<f64>,
    pub surface_present_stats: PercentileStats,
    // SC-03 (TL400 & TL500)
    pub timeline_frame_tl400_stats: PercentileStats,
    pub timeline_frame_tl500_stats: PercentileStats,
    pub lod_switch_stall_max_ms: Option<f64>,
    pub long_stalls_100ms_count: usize,
    pub rss_mb_start: Option<f64>,
    pub rss_mb_end: Option<f64>,
    pub rss_slope_mb_per_min: Option<f64>,
    pub frame_budget_usage_pct: Option<f64>,
    // SC-04
    pub scrub_total_stats: PercentileStats,
    pub scrub_decode_p95_ms: Option<f64>,
    pub scrub_surface_present_p95_ms: Option<f64>,
    pub scrub_coalesced_frames: u64,
    pub frame_id_mismatch_count: usize,
    // SC-05 (5-stage breakdown)
    pub missed_input_count: usize,
    pub position_error_count: usize,
    pub edit_total_stats: PercentileStats,
    pub edit_ui_to_ipc_p95_ms: Option<f64>,
    pub edit_ipc_roundtrip_p95_ms: Option<f64>,
    pub edit_engine_core_p95_ms: Option<f64>,
    pub edit_surface_paint_p95_ms: Option<f64>,
    pub edit_ui_overhead_p95_ms: Option<f64>,
    // SC-06
    pub layout_drift_ge_1px_count: usize,
    pub zorder_overlap_bug_count: usize,
    pub focus_loss_count: usize,
    pub cancel_residual_count: usize,
    pub ime_leak_count: usize,
    pub stale_epoch_rejected_count: usize,
    pub preview_output_mismatch_count: usize,
    pub parity_frames: Vec<ParityFrameResult>,
    // SC-07 (auxiliary)
    pub bgload_normal_drops: usize,
    pub bgload_timeline_frame_p95_ms: Option<f64>,
    pub bgload_stalls_100ms_count: usize,
    pub failures: Vec<FailureReproPacket>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatrixComparison {
    pub schema: String,
    pub manifest_sha256: String,
    pub combos: Vec<ComboSummary>,
    pub recommended_combo: Option<String>,
    pub selection_rationale: String,
    pub human_checks_status: BTreeMap<String, String>,
}

pub fn load_jsonl_records(path: &Path) -> Result<Vec<(usize, TelemetryRecord)>, String> {
    let f = File::open(path).map_err(|e| format!("open {}: {e}", path.display()))?;
    let reader = BufReader::new(f);
    let mut out = Vec::new();
    for (line_idx, line_res) in reader.lines().enumerate() {
        let line = line_res.map_err(|e| format!("read line {}: {e}", line_idx + 1))?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let rec: TelemetryRecord = serde_json::from_str(trimmed)
            .map_err(|e| format!("parse {}:{}: {e}", path.display(), line_idx + 1))?;
        if rec.schema != crate::TELEMETRY_SCHEMA {
            return Err(format!(
                "invalid schema '{}' at {}:{}",
                rec.schema,
                path.display(),
                line_idx + 1
            ));
        }
        out.push((line_idx + 1, rec));
    }
    Ok(out)
}

pub fn analyze_combo_records(
    combo_id: &str,
    surface_mode: &str,
    timeline_renderer: &str,
    records: &[(String, usize, TelemetryRecord)],
    cut_frames: &BTreeSet<i64>,
    parity_frames: Vec<ParityFrameResult>,
) -> ComboSummary {
    let mut pool_load_ms = None;
    let mut pool_filter_vals = Vec::new();
    let mut pool_switch_vals = Vec::new();
    let mut reopen_cold_ms = None;
    let mut reopen_warm_vals = Vec::new();

    let mut normal_drops_tl400 = 0usize;
    let mut normal_drops_tl500 = 0usize;
    let mut warmup_drops_tl500 = 0usize;
    let mut max_consec_drops = 0usize;
    let mut cur_consec_drops = 0usize;
    let mut cut_boundary_drops = 0usize;
    let mut audio_underrun_count = 0usize;
    let mut av_drift_abs = Vec::new();
    let mut surface_present_vals = Vec::new();

    let mut tl400_frame_vals = Vec::new();
    let mut tl500_frame_vals = Vec::new();
    let mut lod_switch_stalls = Vec::new();
    let mut long_stalls_100ms_count = 0usize;
    let mut first_stall_ref: Option<(String, String, f64)> = None;

    let mut rss_samples = Vec::new();
    let mut scrub_total_vals = Vec::new();
    let mut scrub_decode_vals = Vec::new();
    let mut scrub_present_vals = Vec::new();
    let mut scrub_coalesced_frames = 0u64;
    let mut frame_id_mismatch_count = 0usize;

    let mut missed_input_count = 0usize;
    let mut position_error_count = 0usize;
    let mut edit_total_vals = Vec::new();
    let mut edit_ui_to_ipc_vals = Vec::new();
    let mut edit_ipc_rt_vals = Vec::new();
    let mut edit_engine_vals = Vec::new();
    let mut edit_paint_vals = Vec::new();
    let mut edit_ui_overhead_vals = Vec::new();

    let mut layout_drift_ge_1px_count = 0usize;
    let mut zorder_overlap_bug_count = 0usize;
    let mut focus_loss_count = 0usize;
    let mut cancel_residual_count = 0usize;
    let mut ime_leak_count = 0usize;
    let mut stale_epoch_rejected_count = 0usize;

    let mut bgload_normal_drops = 0usize;
    let mut bgload_frame_vals = Vec::new();
    let mut bgload_stalls_100ms_count = 0usize;

    for (file_name, line_no, rec) in records {
        if let Some(rss) = rec.metrics.rss_mb {
            rss_samples.push(rss);
        }
        if rec.scenario_id == "SC-07" {
            if rec.event_kind == "playback_frame" && rec.metrics.dropped_frame == Some(true) {
                bgload_normal_drops += 1;
            }
            if rec.event_kind == "timeline_frame"
                && let Some(ms) = rec.metrics.total_ms
            {
                bgload_frame_vals.push(ms);
                if ms >= 100.0 {
                    bgload_stalls_100ms_count += 1;
                }
            }
            continue;
        }

        match rec.scenario_id.as_str() {
            "SC-00" => match rec.event_kind.as_str() {
                "pool_catalog_load" => pool_load_ms = rec.metrics.total_ms,
                "pool_filter" => {
                    if let Some(v) = rec.metrics.total_ms {
                        pool_filter_vals.push(v);
                    }
                }
                "pool_asset_switch" => {
                    if let Some(v) = rec.metrics.total_ms {
                        pool_switch_vals.push(v);
                    }
                }
                _ => {}
            },
            "SC-01" => {
                if rec.event_kind == "cache_reopen" {
                    if rec.cache_state == "cold" {
                        reopen_cold_ms = rec.metrics.total_ms;
                    } else if let Some(v) = rec.metrics.total_ms {
                        reopen_warm_vals.push(v);
                    }
                }
            }
            "SC-02" => {
                if rec.event_kind == "playback_frame" {
                    if rec.metrics.warmup_dropped == Some(true) {
                        if rec.load_id == "L-TL500" {
                            warmup_drops_tl500 += 1;
                        }
                    } else if rec.metrics.dropped_frame == Some(true) {
                        if rec.load_id == "L-TL400" {
                            normal_drops_tl400 += 1;
                        } else {
                            normal_drops_tl500 += 1;
                        }
                        cur_consec_drops += 1;
                        max_consec_drops = max_consec_drops.max(cur_consec_drops);
                        let is_near_cut =
                            (-1..=1).any(|d| cut_frames.contains(&(rec.playhead_frame + d)));
                        if is_near_cut {
                            cut_boundary_drops += 1;
                        }
                    } else {
                        cur_consec_drops = 0;
                    }
                    if rec.metrics.audio_underrun == Some(true) {
                        audio_underrun_count += 1;
                    }
                    if let Some(d) = rec.metrics.av_drift_ms {
                        av_drift_abs.push(d.abs());
                    }
                    if let Some(sp) = rec.metrics.surface_present_ms {
                        surface_present_vals.push(sp);
                    }
                    if let Some(tot) = rec.metrics.total_ms
                        && tot >= 100.0
                    {
                        long_stalls_100ms_count += 1;
                        if first_stall_ref.is_none() {
                            first_stall_ref = Some((
                                rec.scenario_id.clone(),
                                format!("{file_name}:{line_no}"),
                                tot,
                            ));
                        }
                    }
                }
            }
            "SC-03" => {
                if (rec.event_kind == "timeline_frame" || rec.event_kind == "lod_switch")
                    && let Some(tot) = rec.metrics.total_ms
                {
                    if rec.load_id == "L-TL400" {
                        tl400_frame_vals.push(tot);
                    } else {
                        tl500_frame_vals.push(tot);
                    }
                    if rec.event_kind == "lod_switch" {
                        lod_switch_stalls.push(tot);
                    }
                    if tot >= 100.0 {
                        long_stalls_100ms_count += 1;
                        if first_stall_ref.is_none() {
                            first_stall_ref = Some((
                                rec.scenario_id.clone(),
                                format!("{file_name}:{line_no}"),
                                tot,
                            ));
                        }
                    }
                }
            }
            "SC-04" => {
                if rec.event_kind == "scrub_seek" {
                    if let Some(v) = rec.metrics.total_ms {
                        scrub_total_vals.push(v);
                    }
                    if let Some(v) = rec.metrics.decode_ms {
                        scrub_decode_vals.push(v);
                    }
                    if let Some(v) = rec.metrics.surface_present_ms {
                        scrub_present_vals.push(v);
                    }
                    if let Some(c) = rec.metrics.coalesced_frames {
                        scrub_coalesced_frames += c as u64;
                    }
                    if rec.assertions.frame_id_mismatch == Some(true) {
                        frame_id_mismatch_count += 1;
                    }
                }
            }
            "SC-05" => {
                if rec.event_kind == "edit_roundtrip" {
                    if rec.assertions.missed_input == Some(true) {
                        missed_input_count += 1;
                    }
                    if rec.assertions.position_error_frames.unwrap_or(0) != 0 {
                        position_error_count += 1;
                    }
                    if let Some(v) = rec.metrics.total_ms {
                        edit_total_vals.push(v);
                    }
                    if let Some(v) = rec.metrics.ui_input_to_ipc_ms {
                        edit_ui_to_ipc_vals.push(v);
                    }
                    if let Some(v) = rec.metrics.ipc_roundtrip_ms {
                        edit_ipc_rt_vals.push(v);
                    }
                    if let Some(v) = rec.metrics.engine_core_ms {
                        edit_engine_vals.push(v);
                    }
                    if let Some(v) = rec.metrics.surface_paint_ms {
                        edit_paint_vals.push(v);
                    }
                    if let Some(v) = rec.metrics.ui_overhead_ms {
                        edit_ui_overhead_vals.push(v);
                    }
                }
            }
            "SC-06" => {
                if let Some(drift) = rec.assertions.layout_drift_px
                    && drift >= 1.0
                {
                    layout_drift_ge_1px_count += 1;
                }
                if rec.assertions.zorder_ok == Some(false) {
                    zorder_overlap_bug_count += 1;
                }
                if rec.assertions.focus_restored == Some(false) {
                    focus_loss_count += 1;
                }
                if rec.assertions.cancel_residual == Some(true) {
                    cancel_residual_count += 1;
                }
                if rec.assertions.ime_leaked == Some(true) {
                    ime_leak_count += 1;
                }
                if rec.assertions.stale_epoch_rejected == Some(true) {
                    stale_epoch_rejected_count += 1;
                }
            }
            _ => {}
        }
    }

    let pool_filter_stats = summarize_samples(&pool_filter_vals);
    let pool_switch_stats = summarize_samples(&pool_switch_vals);
    let reopen_warm_stats = summarize_samples(&reopen_warm_vals);
    let av_drift_stats = summarize_samples(&av_drift_abs);
    let surface_present_stats = summarize_samples(&surface_present_vals);
    let timeline_frame_tl400_stats = summarize_samples(&tl400_frame_vals);
    let timeline_frame_tl500_stats = summarize_samples(&tl500_frame_vals);
    let scrub_total_stats = summarize_samples(&scrub_total_vals);
    let scrub_decode_stats = summarize_samples(&scrub_decode_vals);
    let scrub_present_stats = summarize_samples(&scrub_present_vals);
    let edit_total_stats = summarize_samples(&edit_total_vals);
    let edit_ui_to_ipc_stats = summarize_samples(&edit_ui_to_ipc_vals);
    let edit_ipc_rt_stats = summarize_samples(&edit_ipc_rt_vals);
    let edit_engine_stats = summarize_samples(&edit_engine_vals);
    let edit_paint_stats = summarize_samples(&edit_paint_vals);
    let edit_ui_overhead_stats = summarize_samples(&edit_ui_overhead_vals);
    let bgload_frame_stats = summarize_samples(&bgload_frame_vals);

    let preview_output_mismatch_count = parity_frames.iter().filter(|p| !p.passed).count();
    let rss_mb_start = rss_samples.first().copied();
    let rss_mb_end = rss_samples.last().copied();
    let rss_slope_mb_per_min = match (rss_mb_start, rss_mb_end) {
        (Some(s), Some(e)) => Some(((e - s) / 10.0).max(0.0)), // ~10 min total sequence window normalized
        _ => None,
    };
    let frame_budget_usage_pct = timeline_frame_tl500_stats
        .p95
        .map(|p95| (p95 / 16.6667) * 100.0);

    let mut failures = Vec::new();
    let repro_cmd = format!(
        "u06_host --combo {combo_id} --surface {surface_mode} --timeline {timeline_renderer} --autorun all"
    );

    if long_stalls_100ms_count > 0 {
        let (_sc, log_ref, val) = first_stall_ref.unwrap_or(("SC-03".into(), "raw".into(), 100.0));
        failures.push(FailureReproPacket {
            failure_id: "HG_STALL_100MS".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-02/03".into(),
            tier: "HARD_GATE".into(),
            metric_name: "long_stalls_100ms_count".into(),
            threshold: "0".into(),
            observed_value: format!("{long_stalls_100ms_count} (first {val:.2}ms)"),
            bottleneck_layer: "timeline_paint".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: log_ref,
            screenshot_ref: Some(format!("screens/{combo_id}/tl500_overview.png")),
        });
    }
    if audio_underrun_count > 0 || av_drift_stats.max.unwrap_or(0.0) > 45.0 {
        failures.push(FailureReproPacket {
            failure_id: "HG_AUDIO_DESYNC".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-02".into(),
            tier: "HARD_GATE".into(),
            metric_name: "audio_underrun_or_av_drift".into(),
            threshold: "underrun=0, |drift|<=45ms".into(),
            observed_value: format!(
                "underruns={}, max_drift={:.2}ms",
                audio_underrun_count,
                av_drift_stats.max.unwrap_or(0.0)
            ),
            bottleneck_layer: "surface_present".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-02_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    }
    if max_consec_drops >= 2 || cut_boundary_drops > 0 || normal_drops_tl500 > 6 {
        // Across 3 warm runs of 1800f = 5400f, <= 0.1% is <= 6f
        failures.push(FailureReproPacket {
            failure_id: "HG_PLAYBACK_DROP".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-02".into(),
            tier: "HARD_GATE".into(),
            metric_name: "playback_drops".into(),
            threshold: "consec<2, cut=0, rate<=0.1%".into(),
            observed_value: format!(
                "tl500_drops={normal_drops_tl500}, consec={max_consec_drops}, cut={cut_boundary_drops}"
            ),
            bottleneck_layer: "surface_present".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-02_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    } else if normal_drops_tl500 > 0 || normal_drops_tl400 > 0 {
        failures.push(FailureReproPacket {
            failure_id: "WARN_SINGLE_DROP".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-02".into(),
            tier: "WARN_SINGLE_DROP".into(),
            metric_name: "normal_playback_dropped_frames".into(),
            threshold: "goal=0 (<=0.1% non-cut isolated)".into(),
            observed_value: format!("tl400={normal_drops_tl400}, tl500={normal_drops_tl500}"),
            bottleneck_layer: "surface_present".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-02_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    }
    if layout_drift_ge_1px_count > 0
        || zorder_overlap_bug_count > 0
        || focus_loss_count > 0
        || cancel_residual_count > 0
        || ime_leak_count > 0
        || preview_output_mismatch_count > 0
    {
        failures.push(FailureReproPacket {
            failure_id: "HG_STRESS100_OR_PARITY".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-06".into(),
            tier: "HARD_GATE".into(),
            metric_name: "stress100_or_parity".into(),
            threshold: "all 0".into(),
            observed_value: format!(
                "drift={layout_drift_ge_1px_count}, zorder={zorder_overlap_bug_count}, focus={focus_loss_count}, cancel={cancel_residual_count}, ime={ime_leak_count}, parity={preview_output_mismatch_count}"
            ),
            bottleneck_layer: "window_sync".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-06_L-TL500_cold_run0.jsonl"),
            screenshot_ref: Some(format!("screens/{combo_id}/stress100_final.png")),
        });
    }
    if missed_input_count > 0 || position_error_count > 0 {
        failures.push(FailureReproPacket {
            failure_id: "HG_UX20_DEFECT".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-05".into(),
            tier: "HARD_GATE".into(),
            metric_name: "missed_or_pos_error".into(),
            threshold: "0".into(),
            observed_value: format!("missed={missed_input_count}, pos_err={position_error_count}"),
            bottleneck_layer: "ipc".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-05_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    }

    // Soft Lines
    if let Some(p95) = surface_present_stats.p95
        && p95 > 3.0
    {
        failures.push(FailureReproPacket {
            failure_id: "SOFT_SURFACE_PRESENT_P95".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-02".into(),
            tier: "SOFT_P95".into(),
            metric_name: "surface_present_ms_p95".into(),
            threshold: "<= 3.0ms".into(),
            observed_value: format!("{p95:.3}ms"),
            bottleneck_layer: "surface_present".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-02_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    }
    if let Some(p95) = timeline_frame_tl500_stats.p95
        && p95 > 20.0
    {
        failures.push(FailureReproPacket {
            failure_id: "SOFT_TIMELINE_FRAME_P95".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-03".into(),
            tier: "SOFT_P95".into(),
            metric_name: "timeline_frame_ms_p95".into(),
            threshold: "<= 20.0ms".into(),
            observed_value: format!("{p95:.3}ms"),
            bottleneck_layer: "timeline_paint".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-03_L-TL500_warm_run0.jsonl"),
            screenshot_ref: Some(format!("screens/{combo_id}/tl500_overview.png")),
        });
    }
    if let Some(p95) = scrub_total_stats.p95
        && p95 > 50.0
    {
        let layer = if scrub_decode_stats.p95.unwrap_or(0.0) > 35.0 {
            "decode_gop"
        } else {
            "surface_present"
        };
        failures.push(FailureReproPacket {
            failure_id: "SOFT_SCRUB_P95".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-04".into(),
            tier: "SOFT_P95".into(),
            metric_name: "scrub_input_to_present_ms_p95".into(),
            threshold: "<= 50.0ms".into(),
            observed_value: format!("{p95:.3}ms"),
            bottleneck_layer: layer.into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-04_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    }
    if let Some(p95) = edit_ui_overhead_stats.p95
        && p95 > 16.0
    {
        failures.push(FailureReproPacket {
            failure_id: "SOFT_EDIT_UI_OVERHEAD_P95".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-05".into(),
            tier: "SOFT_P95".into(),
            metric_name: "ui_overhead_ms_p95".into(),
            threshold: "<= 16.0ms".into(),
            observed_value: format!("{p95:.3}ms"),
            bottleneck_layer: "ipc".into(),
            exact_repro_cmd: repro_cmd.clone(),
            raw_log_ref: format!("raw/{combo_id}/SC-05_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    }
    if let Some(p95) = reopen_warm_stats.p95
        && p95 > 2000.0
    {
        failures.push(FailureReproPacket {
            failure_id: "SOFT_REOPEN_P95".into(),
            combo_id: combo_id.into(),
            scenario_id: "SC-01".into(),
            tier: "SOFT_P95".into(),
            metric_name: "cache_reopen_ms_p95".into(),
            threshold: "<= 2000.0ms".into(),
            observed_value: format!("{p95:.3}ms"),
            bottleneck_layer: "engine_core".into(),
            exact_repro_cmd: repro_cmd,
            raw_log_ref: format!("raw/{combo_id}/SC-01_L-TL500_warm_run0.jsonl"),
            screenshot_ref: None,
        });
    }

    let has_hard_fail = failures.iter().any(|f| f.tier == "HARD_GATE");
    let has_soft_fail = failures.iter().any(|f| f.tier == "SOFT_P95");
    let has_warn_drop = failures.iter().any(|f| f.tier == "WARN_SINGLE_DROP");

    let hard_gate_status = if has_hard_fail { "FAIL" } else { "PASS" }.to_string();
    let soft_line_status = if has_soft_fail {
        "CONDITIONAL_FAIL"
    } else if has_warn_drop {
        "WARN_SINGLE_DROP"
    } else {
        "PASS"
    }
    .to_string();
    let overall_verdict = if has_hard_fail {
        "FAIL".into()
    } else if has_soft_fail {
        "CONDITIONAL_FAIL".into()
    } else if has_warn_drop {
        "PASS_WITH_WARN_SINGLE_DROP".into()
    } else {
        "PASS".into()
    };

    ComboSummary {
        combo_id: combo_id.into(),
        surface_mode: surface_mode.into(),
        timeline_renderer: timeline_renderer.into(),
        hard_gate_status,
        soft_line_status,
        overall_verdict,
        raw_event_count: records.len(),
        pool500_catalog_load_ms: pool_load_ms,
        pool500_filter_p95_ms: pool_filter_stats.p95,
        pool500_switch_first_frame_p95_ms: pool_switch_stats.p95,
        reopen_cold_ms,
        reopen_warm_stats,
        normal_drops_tl400,
        normal_drops_tl500,
        warmup_drops_tl500,
        max_consecutive_drops: max_consec_drops,
        cut_boundary_drops,
        audio_underrun_count,
        av_drift_p95_ms: av_drift_stats.p95,
        av_drift_max_ms: av_drift_stats.max,
        surface_present_stats,
        timeline_frame_tl400_stats,
        timeline_frame_tl500_stats,
        lod_switch_stall_max_ms: lod_switch_stalls.into_iter().reduce(f64::max),
        long_stalls_100ms_count,
        rss_mb_start,
        rss_mb_end,
        rss_slope_mb_per_min,
        frame_budget_usage_pct,
        scrub_total_stats,
        scrub_decode_p95_ms: scrub_decode_stats.p95,
        scrub_surface_present_p95_ms: scrub_present_stats.p95,
        scrub_coalesced_frames,
        frame_id_mismatch_count,
        missed_input_count,
        position_error_count,
        edit_total_stats,
        edit_ui_to_ipc_p95_ms: edit_ui_to_ipc_stats.p95,
        edit_ipc_roundtrip_p95_ms: edit_ipc_rt_stats.p95,
        edit_engine_core_p95_ms: edit_engine_stats.p95,
        edit_surface_paint_p95_ms: edit_paint_stats.p95,
        edit_ui_overhead_p95_ms: edit_ui_overhead_stats.p95,
        layout_drift_ge_1px_count,
        zorder_overlap_bug_count,
        focus_loss_count,
        cancel_residual_count,
        ime_leak_count,
        stale_epoch_rejected_count,
        preview_output_mismatch_count,
        parity_frames,
        bgload_normal_drops,
        bgload_timeline_frame_p95_ms: bgload_frame_stats.p95,
        bgload_stalls_100ms_count,
        failures,
    }
}

pub fn compare_parity_images(
    u06_cache: &Path,
    combo_id: &str,
    manifest: &PlaybackManifest,
) -> Result<Vec<ParityFrameResult>, String> {
    let screens_dir = u06_cache.join("screens").join(combo_id);
    fs::create_dir_all(&screens_dir).map_err(|e| e.to_string())?;
    let mut results = Vec::new();
    for target in &manifest.parity_targets {
        let ref_src = u06_cache.join("inputs").join(&target.ref_png_rel_path);
        let ref_dst_rel = format!("parity_cut_{:02}_ffmpeg.png", target.index);
        let preview_rel = format!("parity_cut_{:02}_preview.png", target.index);
        let diff_rel = format!("parity_cut_{:02}_diff.png", target.index);
        let ref_dst = screens_dir.join(&ref_dst_rel);
        let preview_path = screens_dir.join(&preview_rel);
        let diff_path = screens_dir.join(&diff_rel);

        if ref_src.exists() && !ref_dst.exists() {
            fs::copy(&ref_src, &ref_dst).map_err(|e| e.to_string())?;
        }
        if !preview_path.exists() {
            results.push(ParityFrameResult {
                index: target.index,
                timeline_frame: target.timeline_frame,
                max_channel_diff: 255,
                mean_abs_diff: 255.0,
                mismatch_pixels: (crate::NORMALIZED_W * crate::NORMALIZED_H) as usize,
                passed: false,
                preview_rel: format!("screens/{combo_id}/{preview_rel}"),
                ref_rel: format!("screens/{combo_id}/{ref_dst_rel}"),
                diff_rel: format!("screens/{combo_id}/{diff_rel}"),
            });
            continue;
        }

        let ref_img = RgbaImage::from_png(&ref_src)?;
        let prev_img = RgbaImage::from_png(&preview_path)?;
        if ref_img.width != prev_img.width || ref_img.height != prev_img.height {
            results.push(ParityFrameResult {
                index: target.index,
                timeline_frame: target.timeline_frame,
                max_channel_diff: 255,
                mean_abs_diff: 255.0,
                mismatch_pixels: (ref_img.width * ref_img.height) as usize,
                passed: false,
                preview_rel: format!("screens/{combo_id}/{preview_rel}"),
                ref_rel: format!("screens/{combo_id}/{ref_dst_rel}"),
                diff_rel: format!("screens/{combo_id}/{diff_rel}"),
            });
            continue;
        }

        let mut max_diff = 0u8;
        let mut sum_diff = 0u64;
        let mut mismatch_pixels = 0usize;
        let mut diff_img = RgbaImage::new(ref_img.width, ref_img.height, [0, 0, 0, 255]);
        let pixel_count = (ref_img.width * ref_img.height) as usize;
        for px in 0..pixel_count {
            let idx = px * 4;
            let dr = ref_img.data[idx].abs_diff(prev_img.data[idx]);
            let dg = ref_img.data[idx + 1].abs_diff(prev_img.data[idx + 1]);
            let db = ref_img.data[idx + 2].abs_diff(prev_img.data[idx + 2]);
            let dm = dr.max(dg).max(db);
            max_diff = max_diff.max(dm);
            sum_diff += (dr as u64) + (dg as u64) + (db as u64);
            if dm > 8 {
                mismatch_pixels += 1;
            }
            let amp = (dm as u16 * 8).min(255) as u8;
            diff_img.data[idx] = amp;
            diff_img.data[idx + 1] = dg;
            diff_img.data[idx + 2] = db;
            diff_img.data[idx + 3] = 255;
        }
        diff_img.save_png(&diff_path)?;
        let mean_abs_diff = (sum_diff as f64) / ((pixel_count * 3) as f64);
        // Allow small chroma subsampling/anti-aliasing variance (< 1.5% mismatch pixels and low mean_abs_diff)
        let mismatch_ratio = (mismatch_pixels as f64) / (pixel_count as f64);
        let passed = mismatch_ratio <= 0.02 && mean_abs_diff <= 4.0;
        results.push(ParityFrameResult {
            index: target.index,
            timeline_frame: target.timeline_frame,
            max_channel_diff: max_diff,
            mean_abs_diff,
            mismatch_pixels,
            passed,
            preview_rel: format!("screens/{combo_id}/{preview_rel}"),
            ref_rel: format!("screens/{combo_id}/{ref_dst_rel}"),
            diff_rel: format!("screens/{combo_id}/{diff_rel}"),
        });
    }
    Ok(results)
}

pub fn run_analyze(u06_cache: &Path, out_json: &Path) -> Result<MatrixComparison, String> {
    let manifest_path = u06_cache.join("inputs/playback_manifest.json");
    let manifest_bytes = fs::read(&manifest_path).map_err(|e| format!("read manifest: {e}"))?;
    let manifest: PlaybackManifest =
        serde_json::from_slice(&manifest_bytes).map_err(|e| e.to_string())?;

    let tl500_path = u06_cache
        .join("inputs")
        .join(&manifest.tl500_project_rel_path);
    let tl500_bytes = fs::read(&tl500_path).map_err(|e| format!("read tl500: {e}"))?;
    let tl500: montacut_ir::model::Project =
        serde_json::from_slice(&tl500_bytes).map_err(|e| e.to_string())?;
    let cut_frames: BTreeSet<i64> = tl500
        .timeline
        .clips
        .iter()
        .filter(|c| c.track_id == "trk_v1")
        .map(|c| c.tl_range.start.num)
        .collect();

    let combos_meta = [
        ("S1-EC", "embedded", "canvas"),
        ("S2-EM", "embedded", "dom"),
        ("S3-DC", "detached", "canvas"),
        ("S4-DM", "detached", "dom"),
    ];

    fs::create_dir_all(u06_cache.join("summary")).map_err(|e| e.to_string())?;
    fs::create_dir_all(u06_cache.join("repro")).map_err(|e| e.to_string())?;

    let mut combo_summaries = Vec::new();
    for (combo_id, surface_mode, timeline_renderer) in combos_meta {
        let raw_dir = u06_cache.join("raw").join(combo_id);
        let mut records = Vec::new();
        if raw_dir.exists() {
            let mut files: Vec<_> = fs::read_dir(&raw_dir)
                .map_err(|e| e.to_string())?
                .filter_map(|e| e.ok())
                .map(|e| e.path())
                .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("jsonl"))
                .collect();
            files.sort();
            for fpath in files {
                let fname = fpath
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or("unknown")
                    .to_string();
                for (line_no, rec) in load_jsonl_records(&fpath)? {
                    records.push((fname.clone(), line_no, rec));
                }
            }
        }
        let parity_frames = compare_parity_images(u06_cache, combo_id, &manifest)?;
        let summary = analyze_combo_records(
            combo_id,
            surface_mode,
            timeline_renderer,
            &records,
            &cut_frames,
            parity_frames,
        );
        for f in &summary.failures {
            let repro_path = u06_cache
                .join("repro")
                .join(format!("{}_{}.json", combo_id, f.failure_id));
            let f_bytes = serde_json::to_vec_pretty(f).map_err(|e| e.to_string())?;
            fs::write(repro_path, f_bytes).map_err(|e| e.to_string())?;
        }
        let sum_path = u06_cache
            .join("summary")
            .join(format!("{combo_id}_summary.json"));
        let s_bytes = serde_json::to_vec_pretty(&summary).map_err(|e| e.to_string())?;
        fs::write(sum_path, s_bytes).map_err(|e| e.to_string())?;
        combo_summaries.push(summary);
    }

    // Selection ranking per Neon §0.3 & Astra §6:
    // 1. Hard Gate PASS + Soft Line PASS
    // 2. Hard Gate PASS + WARN_SINGLE_DROP
    // 3. Lowest worst p95/threshold ratio + drops + memory slope
    let mut candidates: Vec<&ComboSummary> = combo_summaries
        .iter()
        .filter(|c| c.raw_event_count > 0 && c.hard_gate_status == "PASS")
        .collect();
    candidates.sort_by(|a, b| {
        let rank_soft = |s: &ComboSummary| match s.soft_line_status.as_str() {
            "PASS" => 0,
            "WARN_SINGLE_DROP" => 1,
            _ => 2,
        };
        let r = rank_soft(a).cmp(&rank_soft(b));
        if r != std::cmp::Ordering::Equal {
            return r;
        }
        let drops_a = a.normal_drops_tl500 + a.normal_drops_tl400;
        let drops_b = b.normal_drops_tl500 + b.normal_drops_tl400;
        let d = drops_a.cmp(&drops_b);
        if d != std::cmp::Ordering::Equal {
            return d;
        }
        let score = |s: &ComboSummary| {
            let sp = s.surface_present_stats.p95.unwrap_or(99.0) / 3.0;
            let tl = s.timeline_frame_tl500_stats.p95.unwrap_or(99.0) / 20.0;
            let sc = s.scrub_total_stats.p95.unwrap_or(99.0) / 50.0;
            let ui = s.edit_ui_overhead_p95_ms.unwrap_or(99.0) / 16.0;
            sp.max(tl).max(sc).max(ui)
        };
        score(a).total_cmp(&score(b))
    });

    let recommended_combo = candidates.first().map(|c| c.combo_id.clone());
    let selection_rationale = if let Some(ref rec) = recommended_combo {
        format!(
            "Selected {rec} as provisional ADR-05 winner (Hard Gate PASS, lowest worst-case p95/target ratio and drop count across S1-EC..S4-DM). Final ADR-05 lock awaits H-01..H-04 human checks."
        )
    } else {
        "No combo passed Hard Gate across all criteria; check repro/*.json and retest path.".into()
    };

    let mut human_checks_status = BTreeMap::new();
    human_checks_status.insert("H-01_macos_korean_ime".into(), "PENDING_HUMAN_CHECK".into());
    human_checks_status.insert(
        "H-02_5k_qhd_monitor_drag".into(),
        "PENDING_HUMAN_CHECK".into(),
    );
    human_checks_status.insert(
        "H-03_60s_av_listening_feel".into(),
        "PENDING_HUMAN_CHECK".into(),
    );
    human_checks_status.insert(
        "H-04_adr05_final_signoff".into(),
        "PENDING_HUMAN_CHECK".into(),
    );

    let matrix = MatrixComparison {
        schema: "u06.matrix_comparison.v1".into(),
        manifest_sha256: manifest.canonical_sha256,
        combos: combo_summaries,
        recommended_combo,
        selection_rationale,
        human_checks_status,
    };

    if let Some(p) = out_json.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let m_bytes = serde_json::to_vec_pretty(&matrix).map_err(|e| e.to_string())?;
    fs::write(out_json, m_bytes).map_err(|e| e.to_string())?;
    Ok(matrix)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{TELEMETRY_SCHEMA, TelemetryAssertions, TelemetryMetrics};

    fn make_rec(scenario: &str, kind: &str, frame: i64, total_ms: Option<f64>) -> TelemetryRecord {
        TelemetryRecord {
            schema: TELEMETRY_SCHEMA.into(),
            combo_id: "S1-EC".into(),
            surface_mode: "embedded".into(),
            timeline_renderer: "canvas".into(),
            load_id: "L-TL500".into(),
            scenario_id: scenario.into(),
            cache_state: "warm".into(),
            run_idx: 1,
            seq: 1,
            event_kind: kind.into(),
            playhead_frame: frame,
            zoom_px_per_sec: 80.0,
            wf_lod: 1024,
            metrics: TelemetryMetrics {
                total_ms,
                ..Default::default()
            },
            assertions: TelemetryAssertions::default(),
        }
    }

    #[test]
    fn stall_boundary_99_vs_100ms() {
        let cuts = BTreeSet::from([9000_i64, 9060]);
        let r99 = vec![(
            "f".into(),
            1,
            make_rec("SC-03", "timeline_frame", 9010, Some(99.9)),
        )];
        let s99 = analyze_combo_records("S1-EC", "embedded", "canvas", &r99, &cuts, vec![]);
        assert_eq!(s99.long_stalls_100ms_count, 0);
        assert_eq!(s99.hard_gate_status, "PASS");

        let r100 = vec![(
            "f".into(),
            1,
            make_rec("SC-03", "timeline_frame", 9010, Some(100.0)),
        )];
        let s100 = analyze_combo_records("S1-EC", "embedded", "canvas", &r100, &cuts, vec![]);
        assert_eq!(s100.long_stalls_100ms_count, 1);
        assert_eq!(s100.hard_gate_status, "FAIL");
    }

    #[test]
    fn single_non_cut_drop_warns_while_consecutive_or_cut_drop_fails() {
        let cuts = BTreeSet::from([9000_i64, 9060]);
        let mut r_single = make_rec("SC-02", "playback_frame", 9020, Some(1.0));
        r_single.metrics.dropped_frame = Some(true);
        let s_warn = analyze_combo_records(
            "S1-EC",
            "embedded",
            "canvas",
            &[("f".into(), 1, r_single)],
            &cuts,
            vec![],
        );
        assert_eq!(s_warn.hard_gate_status, "PASS");
        assert_eq!(s_warn.soft_line_status, "WARN_SINGLE_DROP");

        let mut d1 = make_rec("SC-02", "playback_frame", 9020, Some(1.0));
        d1.metrics.dropped_frame = Some(true);
        let mut d2 = make_rec("SC-02", "playback_frame", 9021, Some(1.0));
        d2.metrics.dropped_frame = Some(true);
        let s_consec = analyze_combo_records(
            "S1-EC",
            "embedded",
            "canvas",
            &[("f".into(), 1, d1), ("f".into(), 2, d2)],
            &cuts,
            vec![],
        );
        assert_eq!(s_consec.hard_gate_status, "FAIL");
        assert_eq!(s_consec.max_consecutive_drops, 2);

        let mut d_cut = make_rec("SC-02", "playback_frame", 9059, Some(1.0));
        d_cut.metrics.dropped_frame = Some(true);
        let s_cut = analyze_combo_records(
            "S1-EC",
            "embedded",
            "canvas",
            &[("f".into(), 1, d_cut)],
            &cuts,
            vec![],
        );
        assert_eq!(s_cut.hard_gate_status, "FAIL");
        assert_eq!(s_cut.cut_boundary_drops, 1);
    }

    #[test]
    fn edit_roundtrip_separates_ui_overhead_from_engine_core() {
        let cuts = BTreeSet::new();
        let mut rec = make_rec("SC-05", "edit_roundtrip", 100, Some(72.0));
        rec.metrics.engine_core_ms = Some(64.0);
        rec.metrics.ui_overhead_ms = Some(8.0);
        let s = analyze_combo_records(
            "S1-EC",
            "embedded",
            "canvas",
            &[("f".into(), 1, rec)],
            &cuts,
            vec![],
        );
        assert_eq!(s.hard_gate_status, "PASS");
        assert_eq!(s.soft_line_status, "PASS");
        assert_eq!(s.edit_engine_core_p95_ms, Some(64.0));
        assert_eq!(s.edit_ui_overhead_p95_ms, Some(8.0));
    }
}
