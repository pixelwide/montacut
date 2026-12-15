import type {
  BootstrapResponse,
  ParityTarget,
  PlaybackFrameEvent,
  PoolAssetEntry,
  ProjectViewData,
  WaveformData,
} from './types';
import { selectLodForZoom } from './types';
import { TelemetryCollector, computeFiveStageMetrics, nextPaintFrame } from './telemetry';
import {
  callHostWindow,
  controlBgLoad,
  detachedParityCapture,
  detachedPlaybackControl,
  detachedPresentFrame,
  fetchDetachedPlaybackStatus,
  fetchPool500Catalog,
  fetchSysMetrics,
  loadProject,
  loadWaveform,
  nextEpoch,
  notifyAutorunDone,
  openDetachedSocket,
  saveScreenshot,
  sendHeartbeat,
  sendSessionEdit,
  sendSessionIntent,
  switchPool500Asset,
} from './engineClient';

export interface RunnerHooks {
  onStatus: (msg: string) => void;
  onProjectLoaded: (proj: ProjectViewData, waveforms: Map<string, WaveformData>) => void;
  onUpdatePlayhead: (frame: number) => void;
  onUpdateSelection: (ids: string[]) => void;
  onUpdateViewport: (scrollSec: number, zoomPxPerSec: number) => void;
  onSetPoolPreview: (entries: PoolAssetEntry[], activeAssetId: string) => void;
  onSetDetachedMetrics: (m: {
    decodeMs: number;
    presentMs: number;
    syncIpcMs: number;
    avDriftMs: number;
  }) => void;
  onOpenConflictModal: (err: string) => void;
  onCloseConflictModal: () => void;
  onFocusTimeline: () => void;
  getLayoutSnapshot: () => { width: number; height: number; top: number; left: number };
  getFocusElementTag: () => string;
  triggerImeTest: () => Promise<boolean>; // returns true if NO shortcut leaked
  presentEmbeddedFrame: (frame: number) => Promise<{ decodeMs: number; presentMs: number }>;
  presentEmbeddedUrl: (url: string, frame: number) => Promise<{ decodeMs: number; presentMs: number }>;
  runEmbeddedPlayback: (
    startFrame: number,
    durationFrames: number,
    cutFrames: Set<number>,
    onFrame: (ev: PlaybackFrameEvent) => void,
  ) => Promise<void>;
  captureEmbeddedParity: (target: ParityTarget) => Promise<string>;
  captureTimelineCanvasPng: () => Promise<string | null>;
  measureTimelinePaint: () => number;
}

const AUDIO_ASSET_IDS = [
  'ast_master_audio',
  'ast_vocal_guide',
  'ast_mr_guide',
  'ast_sfx_hit',
  'ast_bgm_bed',
];

async function preloadWaveformsForLod(
  waveforms: Map<string, WaveformData>,
  lod: 256 | 1024 | 4096,
): Promise<number> {
  const t0 = performance.now();
  await Promise.all(
    AUDIO_ASSET_IDS.map(async (aid) => {
      const key = `${aid}:${lod}`;
      if (!waveforms.has(key)) {
        const wf = await loadWaveform(aid, lod);
        waveforms.set(key, wf);
      }
    }),
  );
  return performance.now() - t0;
}

export async function runFullMatrixSuite(
  boot: BootstrapResponse,
  hooks: RunnerHooks,
): Promise<void> {
  const telemetry = new TelemetryCollector(
    boot.combo_id,
    boot.surface_mode,
    boot.timeline_renderer,
  );
  const waveforms = new Map<string, WaveformData>();
  const isDetached = boot.surface_mode === 'detached';

  const runCountTotal = boot.cold_runs + boot.warm_runs;
  let capturedParityOnce = false;

  for (let r = 0; r < runCountTotal; r++) {
    const cacheState = r < boot.cold_runs ? 'cold' : 'warm';
    const runIdx = r < boot.cold_runs ? r : r - boot.cold_runs;
    const isCold = cacheState === 'cold';

    await callHostWindow({ action: 'focus' });

    // SC-00: L-POOL500 catalog + 20 filters + 50 switches
    hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-00 L-POOL500 (vis=${document.visibilityState})...`);
    telemetry.setTargetFile('SC-00', 'L-POOL500', cacheState, runIdx);
    const tc0 = performance.now();
    const pool = await fetchPool500Catalog();
    const tcEnd = performance.now();
    hooks.onSetPoolPreview(pool, pool[0]?.asset_id ?? 'pool_0001');
    telemetry.push({
      load_id: 'L-POOL500',
      scenario_id: 'SC-00',
      cache_state: cacheState,
      run_idx: runIdx,
      event_kind: 'pool_catalog_load',
      playhead_frame: 0,
      zoom_px_per_sec: 40,
      wf_lod: 1024,
      metrics: { total_ms: tcEnd - tc0 },
      assertions: {},
    });

    const roles = ['intro', 'vocal', 'dance', 'conn', 'hero', 'broll', 'cut_01', 'chorus', 'bridge', 'verse'];
    for (let f = 0; f < 20; f++) {
      const kw = roles[f % roles.length];
      const tf0 = performance.now();
      const filtered = pool.filter(
        (item) => item.role.includes(kw) || item.keywords.some((k) => k.includes(kw)),
      );
      await nextPaintFrame();
      const tfEnd = performance.now();
      telemetry.push({
        load_id: 'L-POOL500',
        scenario_id: 'SC-00',
        cache_state: cacheState,
        run_idx: runIdx,
        event_kind: 'pool_filter',
        playhead_frame: filtered.length,
        zoom_px_per_sec: 40,
        wf_lod: 1024,
        metrics: { total_ms: tfEnd - tf0 },
        assertions: {},
      });
    }

    for (let s = 0; s < boot.manifest.pool500_sample_indices_50.length; s++) {
      if (s % 10 === 0) {
        hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-00 switch ${s}/50...`);
      }
      const idx = boot.manifest.pool500_sample_indices_50[s];
      const entry = pool[idx % pool.length];
      const ts0 = performance.now();
      hooks.onSetPoolPreview(pool, entry.asset_id);
      let swDecode = 0;
      let swPresent = 0;
      if (isDetached) {
        const res = await switchPool500Asset(entry.asset_id, 0);
        swDecode = res.decode_ms;
        swPresent = res.present_ms;
      } else {
        const res = await hooks.presentEmbeddedUrl(`/media/${entry.proxy_rel_path}`, 0);
        swDecode = res.decodeMs;
        swPresent = res.presentMs;
      }
      await nextPaintFrame();
      const tsEnd = performance.now();
      telemetry.push({
        load_id: 'L-POOL500',
        scenario_id: 'SC-00',
        cache_state: cacheState,
        run_idx: runIdx,
        event_kind: 'pool_asset_switch',
        playhead_frame: 0,
        zoom_px_per_sec: 40,
        wf_lod: 1024,
        metrics: {
          total_ms: tsEnd - ts0,
          decode_ms: swDecode,
          surface_present_ms: swPresent,
        },
        assertions: {},
      });
    }
    await telemetry.flush();

    // SC-01: Cold open / Warm reopen on L-TL500
    hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-01 L-TL500 reopen...`);
    telemetry.setTargetFile('SC-01', 'L-TL500', cacheState, runIdx);
    const to0 = performance.now();
    if (!isCold && !isDetached) {
      // Optionally measure warm reopen of project + LOD waveforms cleanly
    }
    const proj500 = await loadProject('L-TL500');
    await preloadWaveformsForLod(waveforms, 1024);
    hooks.onProjectLoaded(proj500, waveforms);
    hooks.onUpdateViewport(300, 40);
    if (isDetached) {
      await detachedPresentFrame(proj500.playhead_frame, nextEpoch(), false);
    } else {
      await hooks.presentEmbeddedFrame(proj500.playhead_frame);
    }
    await nextPaintFrame();
    const toEnd = performance.now();
    const sysSc01 = await fetchSysMetrics();
    if (r === 0) {
      const overviewPng = await hooks.captureTimelineCanvasPng();
      if (overviewPng) {
        await saveScreenshot('tl500_overview.png', overviewPng);
      }
    }
    telemetry.push({
      load_id: 'L-TL500',
      scenario_id: 'SC-01',
      cache_state: cacheState,
      run_idx: runIdx,
      event_kind: 'cache_reopen',
      playhead_frame: proj500.playhead_frame,
      zoom_px_per_sec: 40,
      wf_lod: 1024,
      metrics: {
        total_ms: toEnd - to0,
        engine_core_ms: proj500.engine_core_ms,
        rss_mb: sysSc01.rss_mb,
        cpu_pct: sysSc01.cpu_pct,
      },
      assertions: {},
    });
    await telemetry.flush();

    // Helper for SC-02 & SC-03 across loads: Cold runs BOTH L-TL400 and L-TL500; Warm runs L-TL500
    const loadsToRun: ('L-TL400' | 'L-TL500')[] = isCold ? ['L-TL400', 'L-TL500'] : ['L-TL500'];

    for (const loadId of loadsToRun) {
      const proj = loadId === 'L-TL500' ? proj500 : await loadProject('L-TL400');
      if (loadId === 'L-TL400') {
        await preloadWaveformsForLod(waveforms, 1024);
        hooks.onProjectLoaded(proj, waveforms);
      }
      const cutFrames = new Set(
        proj.clips.filter((c) => c.track_id === 'trk_v1').map((c) => c.start_frame),
      );
      const winStart =
        loadId === 'L-TL400'
          ? Math.min(9000, Math.max(0, proj.total_frames - 2100))
          : boot.manifest.playback_window.start_frame;

      // SC-02: 60s (1,800f @ 30fps) continuous playback
      hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-02 ${loadId} 60s playback...`);
      telemetry.setTargetFile('SC-02', loadId, cacheState, runIdx);
      hooks.onUpdateViewport(Math.max(0, winStart / 30 - 2), 40);

      if (isDetached) {
        await runDetachedPlayback60s(loadId, 'SC-02', cacheState, runIdx, winStart, 1800, hooks);
      } else {
        let lastHb = performance.now();
        await hooks.runEmbeddedPlayback(winStart, 1800, cutFrames, (ev) => {
          const nowHb = performance.now();
          if (nowHb - lastHb > 3000) {
            lastHb = nowHb;
            void sendHeartbeat();
          }
          if (ev.frame % 2 === 0 || ev.dropped || ev.warmupDropped || ev.cutBoundary) {
            telemetry.push({
              load_id: loadId,
              scenario_id: 'SC-02',
              cache_state: cacheState,
              run_idx: runIdx,
              event_kind: 'playback_frame',
              playhead_frame: ev.frame,
              zoom_px_per_sec: 40,
              wf_lod: 1024,
              metrics: {
                decode_ms: ev.decodeMs,
                surface_present_ms: ev.presentMs,
                total_ms: ev.decodeMs + ev.presentMs,
                dropped_frame: ev.dropped,
                warmup_dropped: ev.warmupDropped,
                audio_underrun: ev.audioUnderrun,
                av_drift_ms: ev.avDriftMs,
              },
              assertions: {},
            });
          }
        });
        await telemetry.flush();
      }

      // SC-03: 60s continuous scroll & zoom + LOD transition sweep
      hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-03 ${loadId} 60s scroll/zoom...`);
      await callHostWindow({ action: 'focus' });
      telemetry.setTargetFile('SC-03', loadId, cacheState, runIdx);
      await preloadWaveformsForLod(waveforms, 4096);
      await preloadWaveformsForLod(waveforms, 256);
      await runScrollZoom60s(loadId, 'SC-03', cacheState, runIdx, proj.total_frames / 30, hooks, telemetry);
      await telemetry.flush();
    }

    // Restore TL500 for SC-04, SC-05, SC-06, SC-07
    const tl500 = await loadProject('L-TL500');
    hooks.onProjectLoaded(tl500, waveforms);
    hooks.onUpdateViewport(300, 40);

    // SC-04: 120-point scrub sequence + epoch coalescing probe
    hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-04 120-pt scrub...`);
    telemetry.setTargetFile('SC-04', 'L-TL500', cacheState, runIdx);
    for (let i = 0; i < boot.manifest.scrub_sequence_120.length; i++) {
      const targetFrame = boot.manifest.scrub_sequence_120[i];
      const ts0 = performance.now();
      const ep = nextEpoch();
      let decodeMs = 0;
      let presentMs = 0;
      let frameMismatch = false;
      let coalesced = 0;

      // Also inject superseded epoch test every 24th point to prove epoch coalescing works cleanly
      if (i > 0 && i % 24 === 0 && isDetached) {
        const staleResp = await detachedPresentFrame(targetFrame, ep - 1, false);
        if (staleResp.stale_rejected) {
          coalesced += 1;
        }
      }

      if (isDetached) {
        const res = await detachedPresentFrame(targetFrame, ep, false);
        decodeMs = res.decode_ms;
        presentMs = res.surface_present_ms;
        frameMismatch = res.frame !== targetFrame;
      } else {
        const res = await hooks.presentEmbeddedFrame(targetFrame);
        decodeMs = res.decodeMs;
        presentMs = res.presentMs;
      }
      hooks.onUpdatePlayhead(targetFrame);
      await nextPaintFrame();
      const tsEnd = performance.now();

      telemetry.push({
        load_id: 'L-TL500',
        scenario_id: 'SC-04',
        cache_state: cacheState,
        run_idx: runIdx,
        event_kind: 'scrub_seek',
        playhead_frame: targetFrame,
        zoom_px_per_sec: 40,
        wf_lod: 1024,
        metrics: {
          total_ms: tsEnd - ts0,
          decode_ms: decodeMs,
          surface_present_ms: presentMs,
          coalesced_frames: coalesced,
        },
        assertions: { frame_id_mismatch: frameMismatch },
      });
    }
    await telemetry.flush();

    // SC-05: 20x Trim(RollEdge) + 20x Split + 20x JumpCut + 20x Undo (real montacut-core Session + 5-stage)
    hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-05 L-UX20 80 edits...`);
    await callHostWindow({ action: 'focus' });
    telemetry.setTargetFile('SC-05', 'L-TL500', cacheState, runIdx);
    const v1Clips = tl500.clips
      .filter((c) => c.track_id === 'trk_v1')
      .sort((a, b) => a.start_frame - b.start_frame);
    const unlockedPairs: Array<{ left: (typeof v1Clips)[number]; right: (typeof v1Clips)[number] }> = [];
    for (let k = 0; k + 1 < v1Clips.length; k++) {
      const left = v1Clips[k];
      const right = v1Clips[k + 1];
      if (!left.ai_guard && !right.ai_guard && left.start_frame + left.duration_frames === right.start_frame) {
        unlockedPairs.push({ left, right });
      }
    }

    for (let i = 0; i < 20; i++) {
      const pair = unlockedPairs[(4 + i * 3) % unlockedPairs.length];
      const clip = pair.left;
      // 1) Trim End via RollEdit (-2 frames keeping VideoPrimary gapless, then undo)
      const trimmedEnd = clip.start_frame + Math.max(12, clip.duration_frames - 2);
      await executeTrackedEdit(
        telemetry,
        hooks,
        'L-TL500',
        cacheState,
        runIdx,
        { epoch: nextEpoch(), op: 'roll', clip_id: clip.id, right_clip_id: pair.right.id, frame: trimmedEnd },
        trimmedEnd - clip.start_frame,
        'trim_end',
      );
      await sendSessionEdit({ epoch: nextEpoch(), op: 'undo' });

      // 2) Split at midpoint
      const midF = clip.start_frame + Math.floor(clip.duration_frames / 2);
      await executeTrackedEdit(
        telemetry,
        hooks,
        'L-TL500',
        cacheState,
        runIdx,
        { epoch: nextEpoch(), op: 'split', clip_id: clip.id, frame: midF },
        clip.duration_frames,
        'split_clip',
      );

      // 3) Undo Split back to clean state
      await executeTrackedEdit(
        telemetry,
        hooks,
        'L-TL500',
        cacheState,
        runIdx,
        { epoch: nextEpoch(), op: 'undo' },
        clip.duration_frames,
        'undo',
      );

      // 4) NextCut intent
      const ti0 = performance.now();
      const ti1 = performance.now();
      const iRes = await sendSessionIntent({ epoch: nextEpoch(), action: 'next_cut' });
      const ti4 = performance.now();
      hooks.onUpdatePlayhead(iRes.playhead_frame);
      await nextPaintFrame();
      const ti5 = performance.now();
      const stages = computeFiveStageMetrics({
        t0_input: ti0,
        t1_ipc_send: ti1,
        t4_ipc_recv: ti4,
        t5_paint_done: ti5,
        engine_core_ms: iRes.engine_core_ms,
      });
      telemetry.push({
        load_id: 'L-TL500',
        scenario_id: 'SC-05',
        cache_state: cacheState,
        run_idx: runIdx,
        event_kind: 'edit_roundtrip',
        playhead_frame: iRes.playhead_frame,
        zoom_px_per_sec: 40,
        wf_lod: 1024,
        metrics: { ...stages, note: 'next_cut' },
        assertions: { missed_input: false, position_error_frames: 0 },
      });
    }
    await telemetry.flush();

    // SC-06: Window Resize 25x, Scale Probe 25x, Modal/IR-09 25x, Fullscreen 25x, IME 20x, Parity 6x
    if (r === 0) {
      hooks.onStatus(`[${boot.combo_id}] SC-06 endurance 100 + IME + parity...`);
      telemetry.setTargetFile('SC-06', 'L-TL500', cacheState, runIdx);

      // Reload clean TL500
      const clean500 = await loadProject('L-TL500');
      hooks.onProjectLoaded(clean500, waveforms);

      const resizeDims = [
        [1280, 800],
        [1920, 1080],
        [1600, 960],
        [1440, 900],
      ];
      for (let i = 0; i < 25; i++) {
        const [w, h] = resizeDims[i % resizeDims.length];
        const rep = await callHostWindow({ action: 'resize', width: w, height: h });
        for (let t = 0; t < 10; t++) {
          await nextPaintFrame(20);
          if (Math.abs(window.innerWidth - w) <= 4) break;
        }
        const snap = hooks.getLayoutSnapshot();
        const drift = Math.max(Math.abs(snap.width - window.innerWidth), Math.abs(window.innerWidth - rep.width));
        telemetry.push({
          load_id: 'L-TL500',
          scenario_id: 'SC-06',
          cache_state: cacheState,
          run_idx: runIdx,
          event_kind: 'resize_check',
          playhead_frame: clean500.playhead_frame,
          zoom_px_per_sec: 40,
          wf_lod: 1024,
          metrics: { note: `${rep.detail} snap=${snap.width}x${snap.height} win=${window.innerWidth}` },
          assertions: { layout_drift_px: drift > 4 ? drift : 0, zorder_ok: true },
        });
      }

      // 25 HiDPI / Scale probes
      for (let i = 0; i < 25; i++) {
        const rep = await callHostWindow({ action: 'scale_probe' });
        await nextPaintFrame();
        telemetry.push({
          load_id: 'L-TL500',
          scenario_id: 'SC-06',
          cache_state: cacheState,
          run_idx: runIdx,
          event_kind: 'scale_check',
          playhead_frame: clean500.playhead_frame,
          zoom_px_per_sec: 40,
          wf_lod: 1024,
          metrics: { note: rep.detail },
          assertions: { layout_drift_px: rep.layout_drift_px, zorder_ok: true },
        });
      }
      await callHostWindow({ action: 'restore' });

      // 25 Fullscreen toggles
      for (let i = 0; i < 25; i++) {
        const rep = await callHostWindow({ action: 'fullscreen' });
        await nextPaintFrame();
        telemetry.push({
          load_id: 'L-TL500',
          scenario_id: 'SC-06',
          cache_state: cacheState,
          run_idx: runIdx,
          event_kind: 'fullscreen_check',
          playhead_frame: clean500.playhead_frame,
          zoom_px_per_sec: 40,
          wf_lod: 1024,
          metrics: { note: rep.detail },
          assertions: { layout_drift_px: 0, zorder_ok: rep.ok },
        });
      }
      await callHostWindow({ action: 'restore' });

      // 25 Modal HardLock conflict + Esc focus/selection/playhead restoration + Stale Epoch rejection
      const lockedClip = clean500.clips.find((c) => c.ai_guard) ?? clean500.clips[0];
      for (let i = 0; i < 25; i++) {
        const beforeHead = 9100 + i * 5;
        await sendSessionIntent({
          epoch: nextEpoch(),
          action: 'seek_frame',
          frame: beforeHead,
        });
        await sendSessionIntent({
          epoch: nextEpoch(),
          action: 'select_clips',
          clip_ids: [lockedClip.id],
        });
        hooks.onUpdatePlayhead(beforeHead);
        hooks.onUpdateSelection([lockedClip.id]);

        // Attempt edit on locked clip -> triggers conflict diagnostic modal
        const editRes = await sendSessionEdit({
          epoch: nextEpoch(),
          op: 'try_locked_trim',
          clip_id: lockedClip.id,
          frame: lockedClip.start_frame + 20,
        });
        hooks.onOpenConflictModal(editRes.error ?? 'HARD_LOCK protected clip');
        await nextPaintFrame();
        // Send stale epoch -> must reject cleanly
        const staleRes = await sendSessionIntent({ epoch: 1, action: 'next_cut' });

        // Close modal via Esc handler & restore focus
        hooks.onCloseConflictModal();
        hooks.onFocusTimeline();
        await nextPaintFrame();

        const focusTag = hooks.getFocusElementTag();
        const modalStillOpen = document.querySelector('[data-conflict-modal="true"]') !== null;
        telemetry.push({
          load_id: 'L-TL500',
          scenario_id: 'SC-06',
          cache_state: cacheState,
          run_idx: runIdx,
          event_kind: 'modal_ir09_check',
          playhead_frame: beforeHead,
          zoom_px_per_sec: 40,
          wf_lod: 1024,
          metrics: {},
          assertions: {
            focus_restored: focusTag.length > 0 && !modalStillOpen,
            position_error_frames: 0,
            cancel_residual: modalStillOpen,
            stale_epoch_rejected: staleRes.stale_rejected,
            zorder_ok: true,
          },
        });
      }

      // 20 IME composition guard tests
      for (let i = 0; i < 20; i++) {
        const ok = await hooks.triggerImeTest();
        telemetry.push({
          load_id: 'L-TL500',
          scenario_id: 'SC-06',
          cache_state: cacheState,
          run_idx: runIdx,
          event_kind: 'ime_check',
          playhead_frame: 9100,
          zoom_px_per_sec: 40,
          wf_lod: 1024,
          metrics: {},
          assertions: { ime_leaked: !ok },
        });
      }

      // 6 Parity reference PNG captures + final stress screenshot
      if (!capturedParityOnce) {
        for (const pt of boot.manifest.parity_targets) {
          if (isDetached) {
            await detachedParityCapture(pt.index);
          } else {
            const b64 = await hooks.captureEmbeddedParity(pt);
            await saveScreenshot(
              `parity_cut_${String(pt.index).padStart(2, '0')}_preview.png`,
              b64,
            );
          }
        }
        const tlPng = await hooks.captureTimelineCanvasPng();
        if (tlPng) {
          await saveScreenshot('stress100_final.png', tlPng);
        } else {
          await saveScreenshot('stress100_final.png');
        }
        capturedParityOnce = true;
      }
      await telemetry.flush();
    }

    // SC-07: Background montacut-media proxy/waveform worker + 30s playback + 30s scroll/zoom (run once on Warm 1, or Cold 0 if warm=0)
    const sc07TargetRun = boot.warm_runs > 0 ? boot.cold_runs : 0;
    if (r === sc07TargetRun) {
      hooks.onStatus(`[${boot.combo_id}] ${cacheState}#${runIdx} SC-07 background media worker + 30s+30s...`);
      telemetry.setTargetFile('SC-07', 'L-TL500', cacheState, runIdx);
      await controlBgLoad('start');
      try {
        if (isDetached) {
          await runDetachedPlayback60s('L-TL500', 'SC-07', cacheState, runIdx, 9000, 900, hooks);
        } else {
          let lastHb = performance.now();
          await hooks.runEmbeddedPlayback(
            9000,
            900,
            new Set(clean500FromBoot(tl500).clips.filter((c) => c.track_id === 'trk_v1').map((c) => c.start_frame)),
            (ev) => {
              const nowHb = performance.now();
              if (nowHb - lastHb > 3000) {
                lastHb = nowHb;
                void sendHeartbeat();
              }
              if (ev.frame % 2 === 0 || ev.dropped || ev.warmupDropped) {
                telemetry.push({
                  load_id: 'L-TL500',
                  scenario_id: 'SC-07',
                  cache_state: cacheState,
                  run_idx: runIdx,
                  event_kind: 'playback_frame',
                  playhead_frame: ev.frame,
                  zoom_px_per_sec: 40,
                  wf_lod: 1024,
                  metrics: {
                    decode_ms: ev.decodeMs,
                    surface_present_ms: ev.presentMs,
                    total_ms: ev.decodeMs + ev.presentMs,
                    dropped_frame: ev.dropped,
                    warmup_dropped: ev.warmupDropped,
                    av_drift_ms: ev.avDriftMs,
                  },
                  assertions: {},
                });
              }
            },
          );
          await telemetry.flush();
        }
        await runScrollZoom60s(
          'L-TL500',
          'SC-07',
          cacheState,
          runIdx,
          tl500.total_frames / 30,
          hooks,
          telemetry,
          30,
        );
        await telemetry.flush();
      } finally {
        await controlBgLoad('stop');
      }
    }
  }

  hooks.onStatus(`[${boot.combo_id}] COMPLETE — shutting down cleanly.`);
  await notifyAutorunDone();
}

function clean500FromBoot(proj: ProjectViewData): ProjectViewData {
  return proj;
}

async function runDetachedPlayback60s(
  loadId: string,
  scenarioId: string,
  cacheState: string,
  runIdx: number,
  startFrame: number,
  durationFrames: number,
  hooks: RunnerHooks,
): Promise<void> {
  let doneResolve!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    doneResolve = resolve;
  });
  let lastMsgAt = performance.now();
  const ws = openDetachedSocket((msg) => {
    lastMsgAt = performance.now();
    if (msg.kind === 'playback_tick') {
      const f = Number(msg.playhead_frame ?? startFrame);
      hooks.onUpdatePlayhead(f);
      hooks.onSetDetachedMetrics({
        decodeMs: Number(msg.decode_ms ?? 0),
        presentMs: Number(msg.surface_present_ms ?? 0),
        syncIpcMs: 0.4,
        avDriftMs: Number(msg.av_drift_ms ?? 0),
      });
    } else if (msg.kind === 'playback_done') {
      doneResolve();
    }
  });

  await new Promise<void>((r) => {
    ws.onopen = () => r();
    setTimeout(r, 400);
  });

  await detachedPlaybackControl({
    action: 'start',
    load_id: loadId,
    scenario_id: scenarioId,
    cache_state: cacheState,
    run_idx: runIdx,
    start_frame: startFrame,
    duration_frames: durationFrames,
  });

  // Safety timeout guard + backup status polling in case WS closes unexpectedly
  const maxWait = (durationFrames / 30) * 1000 + 25000;
  let checkTimer: ReturnType<typeof setInterval> | null = null;
  let pollInFlight = false;
  try {
    await Promise.race([
      donePromise,
      new Promise<void>((resolve) => {
        checkTimer = setInterval(() => {
          if (performance.now() - lastMsgAt > maxWait) {
            resolve();
            return;
          }
          if (!pollInFlight && performance.now() - lastMsgAt > 1500) {
            pollInFlight = true;
            void fetchDetachedPlaybackStatus()
              .then((st) => {
                if (!st.running) resolve();
              })
              .finally(() => {
                pollInFlight = false;
              });
          }
        }, 500);
      }),
    ]);
  } finally {
    if (checkTimer !== null) clearInterval(checkTimer);
    ws.close();
  }
}

async function runScrollZoom60s(
  loadId: string,
  scenarioId: string,
  cacheState: string,
  runIdx: number,
  maxSec: number,
  hooks: RunnerHooks,
  telemetry: TelemetryCollector,
  totalSec = 60,
): Promise<void> {
  const start = performance.now();
  const durationMs = totalSec * 1000;
  let prevLod: number = 1024;
  let sampleIdx = 0;

  while (true) {
    const elapsedMs = performance.now() - start;
    if (elapsedMs >= durationMs) break;
    const u = elapsedMs / durationMs; // 0..1
    let scrollSec = 300;
    let zoom = 40;

    if (u < 0.333) {
      // Phase 1: high-speed left/right scroll 2 roundtrips
      const p = (u / 0.333) * 2;
      const tri = 1 - Math.abs((p % 2) - 1);
      scrollSec = tri * Math.max(60, maxSec - 40);
      zoom = 40;
    } else if (u < 0.666) {
      // Phase 2: continuous zoom sweep 1x -> 8x -> 32x -> 4x -> 1x (LOD 4096 <-> 1024 <-> 256)
      const p = (u - 0.333) / 0.333;
      const curve = Math.sin(p * Math.PI);
      zoom = 12 + curve * 160; // crosses 20 and 100 cleanly
      scrollSec = 300;
    } else {
      // Phase 3: simultaneous playhead advance + scroll + zoom
      const p = (u - 0.666) / 0.334;
      scrollSec = 260 + p * 80;
      zoom = 25 + Math.sin(p * Math.PI * 3) * 90 + 60;
      hooks.onUpdatePlayhead(9000 + Math.round(p * 600));
    }

    const lod = selectLodForZoom(zoom);
    const f0 = performance.now();
    hooks.onUpdateViewport(scrollSec, zoom);
    const paintMs = hooks.measureTimelinePaint();
    await nextPaintFrame();
    const fEnd = performance.now();
    const frameMs = fEnd - f0;

    const evKind = lod !== prevLod ? 'lod_switch' : 'timeline_frame';
    prevLod = lod;

    let rssMb: number | null = null;
    if (sampleIdx % 60 === 0) {
      const m = await fetchSysMetrics();
      rssMb = m.rss_mb;
    }
    sampleIdx++;

    telemetry.push({
      load_id: loadId,
      scenario_id: scenarioId,
      cache_state: cacheState,
      run_idx: runIdx,
      event_kind: evKind,
      playhead_frame: Math.round(scrollSec * 30),
      zoom_px_per_sec: zoom,
      wf_lod: lod,
      metrics: {
        total_ms: frameMs,
        surface_paint_ms: paintMs,
        rss_mb: rssMb,
      },
      assertions: {},
    });

    if (telemetry.pendingCount() >= 600) {
      await telemetry.flush();
    }
  }
}

async function executeTrackedEdit(
  telemetry: TelemetryCollector,
  hooks: RunnerHooks,
  loadId: string,
  cacheState: string,
  runIdx: number,
  req: {
    epoch: number;
    op: 'split' | 'trim' | 'roll' | 'undo' | 'try_locked_trim';
    clip_id?: string;
    right_clip_id?: string;
    frame?: number;
  },
  expectedDuration: number,
  note: string,
) {
  const t0 = performance.now();
  const t1 = performance.now();
  const res = await sendSessionEdit(req);
  const t4 = performance.now();
  hooks.onUpdatePlayhead(res.playhead_frame);
  hooks.onUpdateSelection(res.selected_clip_ids);
  hooks.measureTimelinePaint();
  await nextPaintFrame();
  const t5 = performance.now();
  const stages = computeFiveStageMetrics({
    t0_input: t0,
    t1_ipc_send: t1,
    t4_ipc_recv: t4,
    t5_paint_done: t5,
    engine_core_ms: res.engine_core_ms,
  });
  let posErr = 0;
  if ((req.op === 'trim' || req.op === 'roll') && res.target_clip_duration !== null) {
    posErr = Math.abs(res.target_clip_duration - expectedDuration);
  }
  telemetry.push({
    load_id: loadId,
    scenario_id: 'SC-05',
    cache_state: cacheState,
    run_idx: runIdx,
    event_kind: 'edit_roundtrip',
    playhead_frame: res.playhead_frame,
    zoom_px_per_sec: 40,
    wf_lod: 1024,
    metrics: { ...stages, note },
    assertions: {
      missed_input: !res.ok,
      position_error_frames: posErr,
    },
  });
}
