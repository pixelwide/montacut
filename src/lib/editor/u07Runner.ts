import {
  captureDetachedPng,
  commitKeyboardIntent,
  commitPointerIntent,
  commitRedo,
  commitUndo,
  connectDetachedWs,
  controlPlayback,
  exportHumanCheckPackage,
  fetchSysMetrics,
  loadSpecimen,
  postAutorunDone,
  postHeartbeat,
  presentPreviewFrame,
  reopenProjectStore,
  runCoreParitySuite,
  saveProjectSnapshot,
  selectPreviewBranch,
  sendViewIntent,
  writeU07Artifact,
  type DetachedWsTick,
} from './api';
import {
  createCustomKeymapDoc,
  parseCustomKeymapDoc,
  resolveEffectiveKeymap,
  validateKeymap,
} from './keymap';
import type { PresetId } from './keymapPresets';
import { makeRationalTime } from './timelineMath';
import type { BootstrapResp, JsonRationalTime, PendingHumanCheckItem } from './types';

const PRESET_IDS: PresetId[] = ['fcp', 'premiere', 'resolve', 'capcut'];

export interface MetricSummary {
  count: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  max_ms: number;
  mean_ms: number;
}

export function computePercentileMs(samples: number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(p * sorted.length) - 1),
  );
  return sorted[idx];
}

export function summarizeMetricSamples(samples: number[]): MetricSummary {
  if (samples.length === 0) {
    return { count: 0, p50_ms: 0, p95_ms: 0, p99_ms: 0, max_ms: 0, mean_ms: 0 };
  }
  const sum = samples.reduce((acc, v) => acc + v, 0);
  const maxVal = samples.reduce((m, v) => Math.max(m, v), 0);
  return {
    count: samples.length,
    p50_ms: computePercentileMs(samples, 0.5),
    p95_ms: computePercentileMs(samples, 0.95),
    p99_ms: computePercentileMs(samples, 0.99),
    max_ms: maxVal,
    mean_ms: sum / samples.length,
  };
}

export function evaluateUiOverheadBudget(
  totalE2eMs: number[],
  engineCoreMs: number[],
  budgetMs = 16.0,
): { ui_overhead_ms: MetricSummary; within_budget: boolean } {
  const n = Math.min(totalE2eMs.length, engineCoreMs.length);
  const overheads: number[] = [];
  for (let i = 0; i < n; i += 1) {
    overheads.push(Math.max(0, totalE2eMs[i] - engineCoreMs[i]));
  }
  const ui_overhead_ms = summarizeMetricSamples(overheads);
  return {
    ui_overhead_ms,
    within_budget: ui_overhead_ms.p95_ms <= budgetMs,
  };
}

export function validateHumanCheckPackage(
  checks: PendingHumanCheckItem[],
): { ok: boolean; ids: string[]; allPending: boolean } {
  const expectedIds = ['H-01', 'H-02', 'H-03', 'H-04'];
  const ids = checks.map((c) => c.id);
  const hasAll = expectedIds.every((id) => ids.includes(id));
  const allPending = checks.every((c) => c.status === 'PENDING_HUMAN_CHECK');
  return { ok: hasAll && allPending, ids, allPending };
}

function rt(num: number, fps = 30): JsonRationalTime {
  return makeRationalTime(num, { num: fps, den: 1 });
}

export interface U07RunnerCallbacks {
  onStatus: (text: string) => void;
  onBootstrap: (b: BootstrapResp) => void;
  onToggleModalPreview?: (open: boolean, kind: 'ir09' | 'human' | 'none') => void;
}

export async function runUiParityAndUx20(
  initialBoot: BootstrapResp,
  cb: U07RunnerCallbacks,
): Promise<void> {
  const machineTag = initialBoot.machine_tag ?? 'unspecified';
  try {
    await postHeartbeat(`u07b parity_and_ux20 start (${machineTag})`);
    cb.onStatus('U07b 자동 하네스: 10종 키/마우스 대조 (KP-01~KP-10) 시작...');

    // 1. Core authoritative 10-case parity + DR-01 + MV-X4-PROD + L-UX20 + A/B 20
    const coreReport = await runCoreParitySuite();

    // 2. Verify all 4 keymap presets (30 actions, 0 conflicts, DR-01 non-ripple default)
    const keymapMatrix = PRESET_IDS.map((preset) => {
      const effective = resolveEffectiveKeymap(preset, {});
      const conflicts = validateKeymap(effective);
      const doc = createCustomKeymapDoc(preset, {});
      const parsed = parseCustomKeymapDoc(doc);
      return {
        preset,
        action_count: Object.keys(effective).length,
        conflict_count: conflicts.length,
        roundtrip_ok: parsed?.base_preset === preset,
      };
    });
    await writeU07Artifact({
      rel_path: 'raw/keymap_30x4_conflicts.json',
      content: JSON.stringify({ machine_tag: machineTag, presets: keymapMatrix }, null, 2),
    });

    // 3. Live Host HTTP+UI verification on MV V0 (900f, 1344x768)
    let mvBoot = await loadSpecimen('mv_v0');
    cb.onBootstrap(mvBoot);
    await presentPreviewFrame({ timeline_frame: 360, show_safe_area: true, show_timecode: true, show_subtitles: true });
    const mvScreen = await captureDetachedPng({
      filename: 'mv_900f_parity.png',
      timeline_frame: 360,
    });

    // Live IR-09 blocking test on clp_expr_F (HARD_LOCK [240,300))
    await sendViewIntent({ intent: { SelectClips: ['clp_expr_F'] } });
    await sendViewIntent({
      intent: { Transport: { StepFrames: 300 - mvBoot.view_state.playhead.num } },
    });
    await sendViewIntent({ intent: { SetTimelineFocus: true } });
    const preLockHash = mvBoot.hashes.state_hash;
    const ir09Res = await commitKeyboardIntent({
      NudgeTrimEdge: {
        clip_id: 'clp_expr_F',
        edge: 'End',
        delta_frames: -2,
        ripple: false,
      },
    });
    const ir09ImmutOk = ir09Res.hashes.state_hash === preLockHash && ir09Res.outcome.Rejected !== undefined;
    cb.onToggleModalPreview?.(true, 'ir09');
    const ir09Screen = await captureDetachedPng({
      filename: 'ir09_conflict_modal.png',
      timeline_frame: 300,
    });
    cb.onToggleModalPreview?.(false, 'none');

    // Live MV-X4-PROD: Edit -> Save -> Reopen Store -> Undo -> Redo
    const splitRes = await commitKeyboardIntent({
      SplitAtPlayhead: {
        track_id: 'trk_v1',
        clip_id: 'clp_dance_D',
        left_clip_id: 'clp_ui_x4_l',
        right_clip_id: 'clp_ui_x4_r',
      },
    });
    const editedHash = splitRes.hashes.state_hash;
    await saveProjectSnapshot();
    const reopened = await reopenProjectStore();
    const afterUndo = await commitUndo();
    const afterRedo = await commitRedo();
    const mvX4LiveOk =
      reopened.ok &&
      afterUndo.hashes.state_hash === preLockHash &&
      afterRedo.hashes.state_hash === editedHash;

    // Live A/B fixed toggle x20 on UI/host session
    await postHeartbeat('u07b fixed A/B toggle x20');
    const abRefRev = afterRedo.project.current_rev;
    const abRefHash = afterRedo.hashes.state_hash;
    let abMismatch = 0;
    const abBranches: (string | null)[] = [null, 'ab_readonly_opt_a', 'ab_readonly_opt_b'];
    for (let i = 0; i < 20; i += 1) {
      const pick = abBranches[i % 3];
      await selectPreviewBranch(pick);
      if (i === 1) {
        await presentPreviewFrame({ timeline_frame: 360, show_safe_area: true, show_timecode: true, show_subtitles: true });
        await captureDetachedPng({ filename: 'ab_branch_overlay.png', timeline_frame: 360 });
      }
    }
    const postAb = await selectPreviewBranch(null);
    if (postAb.view_state && postAb.view_state.preview_branch_id !== null) {
      abMismatch += 1;
    }

    // 4. Live Host HTTP+UI verification on Shorts (450f, 1080x1920)
    await postHeartbeat('u07b shorts KP-09/KP-10 live check');
    const shortsBoot = await loadSpecimen('shorts_v0');
    cb.onBootstrap(shortsBoot);
    await presentPreviewFrame({ timeline_frame: 210, show_safe_area: true, show_timecode: true, show_subtitles: true });
    const shortsScreen = await captureDetachedPng({
      filename: 'shorts_9x16_metal.png',
      timeline_frame: 210,
    });
    const shortsKeyPre = shortsBoot.hashes.state_hash;
    const shortsBlk = await commitPointerIntent({
      DropAssetInsert: {
        track_id: 'trk_v1',
        target_time: rt(90, 30),
        asset_id: 'ast_reaction_alt',
        src_range: { start: rt(0, 30), end: rt(15, 30) },
        new_clip_id: 'clp_ui_sh_blk',
        role_hint: null,
        ripple_override: true,
        snap_targets: [],
      },
    });
    const shortsBlkOk =
      shortsBlk.outcome.Rejected !== undefined && shortsBlk.hashes.state_hash === shortsKeyPre;

    // 5. Capture Human Check Drawer screenshot + export pending package
    cb.onToggleModalPreview?.(true, 'human');
    const hcScreen = await captureDetachedPng({
      filename: 'human_check_drawer.png',
      timeline_frame: 210,
    });
    cb.onToggleModalPreview?.(false, 'none');

    const hcExport = await exportHumanCheckPackage({
      items: shortsBoot.pending_human_checks,
      notes: 'U07b autorun parity_and_ux20 support package (operator check pending)',
    });

    const summary = {
      schema: 'montacut.u07.parity_ux20_summary.v1',
      machine_tag: machineTag,
      core_parity_ok: coreReport.ok,
      core_cases_count: coreReport.cases.length,
      keymap_4x30_ok: keymapMatrix.every((k) => k.conflict_count === 0 && k.roundtrip_ok),
      live_checks: {
        ir09_immutable_ok: ir09ImmutOk,
        mv_x4_prod_live_ok: mvX4LiveOk,
        ab_toggle_20_ok: abMismatch === 0 && coreReport.ab_toggle_20.ok,
        ab_ref_rev: abRefRev,
        ab_ref_hash: abRefHash,
        shorts_canvas: shortsBoot.canvas,
        shorts_lock05_block_ok: shortsBlkOk,
      },
      screenshots: {
        mv_screen: mvScreen,
        ir09_screen: ir09Screen,
        shorts_screen: shortsScreen,
        human_check_screen: hcScreen,
      },
      human_check_package: hcExport,
      ux20: coreReport.ux20,
      ab_toggle_20: coreReport.ab_toggle_20,
    };

    await writeU07Artifact({
      rel_path: `summary/parity_ux20_${machineTag}.json`,
      content: JSON.stringify(summary, null, 2),
    });
    cb.onStatus(
      `U07b parity_and_ux20 완료 (ok=${coreReport.ok && mvX4LiveOk && shortsBlkOk}, machine=${machineTag})`,
    );
  } finally {
    await postHeartbeat('u07b parity_and_ux20 done').catch(() => {});
    await postAutorunDone().catch(() => {});
  }
}

async function runSinglePlaybackWindow(
  durationFrames: number,
  maxWaitMs: number,
  heartbeatLabel: string,
): Promise<{
  frames_rendered: number;
  dropped_frames: number;
  warmup_drops: number;
  audio_underruns: number;
  decode_ms: MetricSummary;
  present_ms: MetricSummary;
  av_drift_max_ms: number;
  wall_ms: number;
}> {
  const decodeSamples: number[] = [];
  const presentSamples: number[] = [];
  let framesRendered = 0;
  let droppedFrames = 0;
  let warmupDrops = 0;
  let audioUnderruns = 0;
  let avDriftMax = 0;
  const t0 = performance.now();

  await new Promise<void>((resolve) => {
    let settled = false;
    let disconnect = () => {};
    let lastBeatAt = performance.now();

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      disconnect();
      resolve();
    };

    const timer = setTimeout(() => {
      void controlPlayback({ action: 'stop' }).finally(finish);
    }, maxWaitMs);

    disconnect = connectDetachedWs((msg: DetachedWsTick) => {
      if (msg.kind === 'playback_tick') {
        framesRendered += 1;
        if (msg.decode_ms !== undefined) decodeSamples.push(msg.decode_ms);
        if (msg.surface_present_ms !== undefined) presentSamples.push(msg.surface_present_ms);
        if (msg.av_drift_ms !== undefined) avDriftMax = Math.max(avDriftMax, msg.av_drift_ms);
        if (msg.dropped_frame) droppedFrames += 1;
        if (msg.warmup_dropped) warmupDrops += 1;
        if (msg.audio_underrun) audioUnderruns += 1;
        if (performance.now() - lastBeatAt > 8000) {
          lastBeatAt = performance.now();
          void postHeartbeat(`${heartbeatLabel}: frame=${msg.playhead_frame ?? 0}`);
        }
      } else if (msg.kind === 'playback_done') {
        if (msg.frames_rendered !== undefined && msg.frames_rendered > framesRendered) {
          framesRendered = msg.frames_rendered;
        }
        finish();
      }
    });

    void controlPlayback({
      action: 'play',
      start_frame: 0,
      rate: 1.0,
      duration_frames: durationFrames,
    }).catch(() => {
      finish();
    });
  });

  await controlPlayback({ action: 'stop' }).catch(() => {});
  return {
    frames_rendered: framesRendered,
    dropped_frames: droppedFrames,
    warmup_drops: warmupDrops,
    audio_underruns: audioUnderruns,
    decode_ms: summarizeMetricSamples(decodeSamples),
    present_ms: summarizeMetricSamples(presentSamples),
    av_drift_max_ms: avDriftMax,
    wall_ms: performance.now() - t0,
  };
}

export async function runUiLoad400_500(
  initialBoot: BootstrapResp,
  cb: U07RunnerCallbacks,
): Promise<void> {
  const machineTag = initialBoot.machine_tag ?? 'unspecified';
  const coldRuns = Math.max(0, initialBoot.cold_runs ?? 1);
  const warmRuns = Math.max(0, initialBoot.warm_runs ?? 3);
  const measureUncached = initialBoot.measure_uncached_scrub ?? true;
  const specimens: Array<'tl400' | 'tl500'> = ['tl400', 'tl500'];
  const allPassReports: unknown[] = [];

  try {
    for (const spec of specimens) {
      const totalPasses = coldRuns + warmRuns;
      for (let passIdx = 0; passIdx < totalPasses; passIdx += 1) {
        const phase = passIdx < coldRuns ? 'cold' : 'warm';
        const runLabel = `${spec}_${phase}_${passIdx + 1}`;
        await postHeartbeat(`u07b load ${runLabel} start (${machineTag})`);
        cb.onStatus(`U07b 부하 계측: ${runLabel} 실행 중...`);

        // SC-01: Specimen Open & Load
        const tLoad0 = performance.now();
        const loaded = await loadSpecimen(spec);
        const sc01LoadMs = performance.now() - tLoad0;
        cb.onBootstrap(loaded);
        const maxFrame = Math.max(30, loaded.project.timeline.sequence.target_duration.num - 1);
        const targetClipId = loaded.project.timeline.clips.find(
          (c) => c.track_id.startsWith('trk_v') && c.tl_range.end.num - c.tl_range.start.num >= 20,
        )?.clip_id;

        if (passIdx === 0) {
          await presentPreviewFrame({
            timeline_frame: Math.min(180, maxFrame),
            show_safe_area: true,
            show_timecode: true,
            show_subtitles: true,
          });
          await captureDetachedPng({
            filename: `${spec}_load_preview.png`,
            timeline_frame: Math.min(180, maxFrame),
          });
        }

        // SC-02: Scroll/Zoom 20 steps + frame present
        const sc02TotalMs: number[] = [];
        for (let z = 0; z < 20; z += 1) {
          const f = Math.round((z / 19) * maxFrame);
          const tz0 = performance.now();
          await sendViewIntent({
            intent: {
              Transport: {
                StepFrames: f - (z === 0 ? 0 : Math.round(((z - 1) / 19) * maxFrame)),
              },
            },
          });
          await presentPreviewFrame({ timeline_frame: f, epoch: 1000 + z });
          sc02TotalMs.push(performance.now() - tz0);
        }

        // SC-03: Continuous playback (max 1800f = 60s on Warm, 300f on Cold if faster or 1800f full)
        const playFrames = Math.min(maxFrame, phase === 'warm' ? 1800 : 300);
        const sc03 = await runSinglePlaybackWindow(
          playFrames,
          playFrames >= 1800 ? 75_000 : 25_000,
          `sc03_${runLabel}`,
        );

        // SC-04: Scrub 120 points CACHED (with stale epoch probe at 24, 48, 72, 96)
        await postHeartbeat(`sc04 cached ${runLabel}`);
        const sc04CachedTotal: number[] = [];
        const sc04CachedDecode: number[] = [];
        const sc04CachedPresent: number[] = [];
        let cachedHits = 0;
        let staleRejectedCount = 0;
        let currentEpoch = 5000;
        for (let i = 0; i < 120; i += 1) {
          const targetF = Math.min(maxFrame, Math.round((i / 119) * maxFrame));
          currentEpoch += 1;
          const sendEpoch = i === 24 || i === 48 || i === 72 || i === 96 ? currentEpoch - 2 : currentEpoch;
          const ts0 = performance.now();
          const res = await presentPreviewFrame({
            timeline_frame: targetF,
            epoch: sendEpoch,
            use_cache: true,
          });
          sc04CachedTotal.push(performance.now() - ts0);
          sc04CachedDecode.push(res.decode_ms);
          sc04CachedPresent.push(res.surface_present_ms);
          if (res.cache_hit) cachedHits += 1;
          if (res.stale_rejected) staleRejectedCount += 1;
        }

        // SC-04: Uncached split (OPEN-R12-5, 60 points for bounded time or 120 points)
        const sc04UncachedTotal: number[] = [];
        const sc04UncachedDecode: number[] = [];
        if (measureUncached) {
          await postHeartbeat(`sc04 uncached ${runLabel}`);
          for (let i = 0; i < 60; i += 1) {
            const targetF = Math.min(maxFrame, Math.round((i / 59) * maxFrame));
            const tu0 = performance.now();
            const res = await presentPreviewFrame({
              timeline_frame: targetF,
              use_cache: false,
            });
            sc04UncachedTotal.push(performance.now() - tu0);
            sc04UncachedDecode.push(res.decode_ms);
          }
        }

        // SC-05: 5-stage edit responsiveness (engine_core_ms vs ui_overhead_ms)
        const sc05Total: number[] = [];
        const sc05Core: number[] = [];
        if (targetClipId) {
          for (let e = 0; e < 8; e += 1) {
            const clip = loaded.project.timeline.clips.find((c) => c.clip_id === targetClipId);
            if (!clip) break;
            const splitF = Math.floor((clip.tl_range.start.num + clip.tl_range.end.num) / 2);
            await sendViewIntent({
              intent: { Transport: { StepFrames: splitF - loaded.view_state.playhead.num } },
            });
            const te0 = performance.now();
            const editRes = await commitKeyboardIntent({
              SplitAtPlayhead: {
                track_id: clip.track_id,
                clip_id: clip.clip_id,
                left_clip_id: `clp_sc05_l_${passIdx}_${e}`,
                right_clip_id: `clp_sc05_r_${passIdx}_${e}`,
              },
            });
            sc05Total.push(performance.now() - te0);
            sc05Core.push(editRes.engine_core_ms);
            await commitUndo();
          }
        }
        const sc05Budget = evaluateUiOverheadBudget(sc05Total, sc05Core, 16.0);
        const sys = await fetchSysMetrics().catch(() => ({ rss_mb: 0, cpu_pct: 0 }));

        const row = {
          specimen: spec,
          machine_tag: machineTag,
          phase,
          pass_index: passIdx + 1,
          clip_count: loaded.project.timeline.clips.length,
          duration_frames: loaded.project.timeline.sequence.target_duration.num,
          rss_mb: sys.rss_mb,
          cpu_pct: sys.cpu_pct,
          sc01_load_ms: sc01LoadMs,
          sc02_zoom_scroll_ms: summarizeMetricSamples(sc02TotalMs),
          sc03_playback: sc03,
          sc04_scrub_cached: {
            total_ms: summarizeMetricSamples(sc04CachedTotal),
            decode_ms: summarizeMetricSamples(sc04CachedDecode),
            surface_present_ms: summarizeMetricSamples(sc04CachedPresent),
            cache_hit_rate: cachedHits / 120,
            stale_rejected_count: staleRejectedCount,
          },
          sc04_scrub_uncached: measureUncached
            ? {
                total_ms: summarizeMetricSamples(sc04UncachedTotal),
                decode_ms: summarizeMetricSamples(sc04UncachedDecode),
              }
            : null,
          sc05_edit: {
            total_e2e_ms: summarizeMetricSamples(sc05Total),
            engine_core_ms: summarizeMetricSamples(sc05Core),
            ...sc05Budget,
          },
        };
        allPassReports.push(row);
        await writeU07Artifact({
          rel_path: `raw/load_${spec}_${machineTag}.jsonl`,
          content: JSON.stringify(row) + '\n',
          append: true,
        });
      }
    }

    await writeU07Artifact({
      rel_path: `summary/load_400_500_${machineTag}.json`,
      content: JSON.stringify(
        {
          schema: 'montacut.u07.load_summary.v1',
          machine_tag: machineTag,
          cold_runs: coldRuns,
          warm_runs: warmRuns,
          measure_uncached_scrub: measureUncached,
          passes: allPassReports,
        },
        null,
        2,
      ),
    });

    await exportHumanCheckPackage({
      items: initialBoot.pending_human_checks,
      notes: `U07b 400/500-cut load completed on ${machineTag}; H-01..H-04 await human verification.`,
    });
    cb.onStatus(`U07b 400/500컷 부하 계측 완료 (machine=${machineTag})`);
  } finally {
    await postHeartbeat(`u07b load_400_500 done (${machineTag})`).catch(() => {});
    await postAutorunDone().catch(() => {});
  }
}
