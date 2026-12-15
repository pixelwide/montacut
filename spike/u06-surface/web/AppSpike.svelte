<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type {
    BeatView,
    BootstrapResponse,
    ClipView,
    ParityTarget,
    PoolAssetEntry,
    ProjectViewData,
    TrackView,
    WaveformData,
  } from './lib/types';
  import { fetchBootstrap, sendHeartbeat } from './lib/engineClient';
  import { runFullMatrixSuite } from './lib/scenarioRunner';
  import TimelineCanvas from './components/TimelineCanvas.svelte';
  import TimelineDom from './components/TimelineDom.svelte';
  import EmbeddedViewer from './components/EmbeddedViewer.svelte';
  import DetachedController from './components/DetachedController.svelte';
  import ConflictModalAndIme from './components/ConflictModalAndIme.svelte';

  let rootEl = $state<HTMLDivElement | null>(null);
  let timelineContainerEl = $state<HTMLElement | null>(null);
  let boot = $state<BootstrapResponse | null>(null);
  let statusText = $state('Initializing U06 host bootstrap...');

  let tracks = $state<TrackView[]>([]);
  let clips = $state<ClipView[]>([]);
  let beats = $state<BeatView[]>([]);
  let waveforms = $state<Map<string, WaveformData>>(new Map());
  let playheadFrame = $state(9000);
  let selectedClipIds = $state<string[]>([]);
  let scrollSec = $state(295);
  let zoomPxPerSec = $state(40);

  let poolEntries = $state<PoolAssetEntry[]>([]);
  let activePoolAssetId = $state('pool_0001');
  let modalOpen = $state(false);
  let conflictError = $state('');

  let detachedMetrics = $state({
    decodeMs: 0,
    presentMs: 0,
    syncIpcMs: 0,
    avDriftMs: 0,
  });

  let embeddedViewerRef: EmbeddedViewer | null = $state(null);
  let canvasTimelineRef: TimelineCanvas | null = $state(null);
  let domTimelineRef: TimelineDom | null = $state(null);
  let conflictImeRef: ConflictModalAndIme | null = $state(null);

  function measureTimeline(): number {
    if (boot?.timeline_renderer === 'dom') {
      return domTimelineRef?.measureAndDraw() ?? 0;
    }
    return canvasTimelineRef?.measureAndDraw() ?? 0;
  }

  onMount(async () => {
    try {
      const b = await fetchBootstrap();
      boot = b;
      statusText = `Loaded ${b.combo_id} (${b.surface_mode} + ${b.timeline_renderer})`;
      await tick();

      if (b.autorun === 'all') {
        await runFullMatrixSuite(b, {
          onStatus: (msg) => {
            statusText = msg;
            void sendHeartbeat(msg);
          },
          onProjectLoaded: (proj: ProjectViewData, wfs: Map<string, WaveformData>) => {
            tracks = proj.tracks;
            clips = proj.clips;
            beats = proj.beats;
            waveforms = wfs;
            playheadFrame = proj.playhead_frame;
            selectedClipIds = proj.selected_clip_ids;
          },
          onUpdatePlayhead: (f) => {
            playheadFrame = f;
          },
          onUpdateSelection: (ids) => {
            selectedClipIds = ids;
          },
          onUpdateViewport: (s, z) => {
            scrollSec = s;
            zoomPxPerSec = z;
          },
          onSetPoolPreview: (entries, aid) => {
            poolEntries = entries;
            activePoolAssetId = aid;
          },
          onSetDetachedMetrics: (m) => {
            detachedMetrics = m;
          },
          onOpenConflictModal: (err) => {
            conflictError = err;
            modalOpen = true;
          },
          onCloseConflictModal: () => {
            modalOpen = false;
          },
          onFocusTimeline: () => {
            timelineContainerEl?.focus();
          },
          getLayoutSnapshot: () => {
            const rect = rootEl?.getBoundingClientRect();
            return {
              width: Math.round(rect?.width ?? window.innerWidth),
              height: Math.round(rect?.height ?? window.innerHeight),
              top: Math.round(rect?.top ?? 0),
              left: Math.round(rect?.left ?? 0),
            };
          },
          getFocusElementTag: () => document.activeElement?.tagName ?? '',
          triggerImeTest: async () => {
            conflictImeRef?.focusSubtitleInput();
            await tick();
            const beforeHead = playheadFrame;
            const input = document.querySelector('.ime-input') as HTMLInputElement | null;
            if (!input) return false;
            input.dispatchEvent(new CompositionEvent('compositionstart', { data: 'ㄱ' }));
            await tick();
            for (const key of [' ', 'j', 'k', 'l', 's', 'ArrowLeft']) {
              input.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
              );
            }
            input.dispatchEvent(new CompositionEvent('compositionend', { data: '가' }));
            await tick();
            timelineContainerEl?.focus();
            return playheadFrame === beforeHead;
          },
          presentEmbeddedFrame: async (frame) => {
            if (!embeddedViewerRef) return { decodeMs: 0, presentMs: 0 };
            return embeddedViewerRef.presentTimelineFrame(frame);
          },
          presentEmbeddedUrl: async (url, frame) => {
            if (!embeddedViewerRef) return { decodeMs: 0, presentMs: 0 };
            return embeddedViewerRef.presentUrlFrame(url, frame);
          },
          runEmbeddedPlayback: async (startF, durF, cutFrames, onFrame) => {
            if (!embeddedViewerRef) return;
            await embeddedViewerRef.runRealtimePlayback(startF, durF, cutFrames, onFrame);
          },
          captureEmbeddedParity: async (target: ParityTarget) => {
            if (!embeddedViewerRef) return '';
            return embeddedViewerRef.captureParityPng(target);
          },
          captureTimelineCanvasPng: async () => {
            const c = document.querySelector('.timeline-canvas') as HTMLCanvasElement | null;
            if (c) return c.toDataURL('image/png');
            return domTimelineRef?.captureOverviewPng() ?? null;
          },
          measureTimelinePaint: () => measureTimeline(),
        });
      }
    } catch (e) {
      const msg = `ERROR: ${String(e)}`;
      statusText = msg;
      void sendHeartbeat(msg);
    }
  });
</script>

<div class="spike-shell" bind:this={rootEl}>
  <header class="top-bar">
    <strong>Montacut DEV-U06 Spike</strong>
    {#if boot}
      <span class="pill">{boot.combo_id}</span>
      <span class="pill">Surface: {boot.surface_mode}</span>
      <span class="pill">Timeline: {boot.timeline_renderer}</span>
    {/if}
    <span class="status">{statusText}</span>
  </header>

  <main class="upper-split">
    <aside class="pool-pane">
      <div class="pane-head">L-POOL500 ({poolEntries.length}) · Active: {activePoolAssetId}</div>
      <div class="pool-list">
        {#each poolEntries.slice(0, 24) as item (item.asset_id)}
          <div class="pool-item" class:active={item.asset_id === activePoolAssetId}>
            <span
              class="swatch"
              style="background: rgb({item.rgb[0]}, {item.rgb[1]}, {item.rgb[2]})"
            ></span>
            <span>{item.asset_id} · {item.role}</span>
          </div>
        {/each}
      </div>
    </aside>

    <section class="preview-pane">
      {#if boot?.surface_mode === 'detached'}
        <DetachedController
          {playheadFrame}
          lastPresentMs={detachedMetrics.presentMs}
          lastDecodeMs={detachedMetrics.decodeMs}
          lastSyncIpcMs={detachedMetrics.syncIpcMs}
          avDriftMs={detachedMetrics.avDriftMs}
        />
      {:else}
        <EmbeddedViewer
          bind:this={embeddedViewerRef}
          {clips}
          {playheadFrame}
          onPlayheadUpdate={(f) => {
            playheadFrame = f;
          }}
        />
      {/if}
    </section>
  </main>

  <ConflictModalAndIme
    bind:this={conflictImeRef}
    {modalOpen}
    {conflictError}
    onCloseModal={() => {
      modalOpen = false;
      timelineContainerEl?.focus();
    }}
    onShortcutConsumed={() => {}}
  />

  <section
    class="timeline-pane"
    bind:this={timelineContainerEl}
    tabindex="-1"
    data-timeline-focus="true"
  >
    {#if boot?.timeline_renderer === 'dom'}
      <TimelineDom
        bind:this={domTimelineRef}
        {tracks}
        {clips}
        {beats}
        {waveforms}
        {playheadFrame}
        {selectedClipIds}
        {scrollSec}
        {zoomPxPerSec}
        onSelectClip={(id) => {
          selectedClipIds = [id];
        }}
        onSeekFrame={(f) => {
          playheadFrame = f;
        }}
      />
    {:else}
      <TimelineCanvas
        bind:this={canvasTimelineRef}
        {tracks}
        {clips}
        {beats}
        {waveforms}
        {playheadFrame}
        {selectedClipIds}
        {scrollSec}
        {zoomPxPerSec}
        onSelectClip={(id) => {
          selectedClipIds = [id];
        }}
        onSeekFrame={(f) => {
          playheadFrame = f;
        }}
      />
    {/if}
  </section>
</div>

<style>
  :global(html, body) {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #020617;
    color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, sans-serif;
  }
  .spike-shell {
    display: flex;
    flex-direction: column;
    width: 100vw;
    height: 100vh;
    overflow: hidden;
  }
  .top-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 12px;
    background: #0f172a;
    border-bottom: 1px solid #1e293b;
    font-size: 12px;
  }
  .pill {
    background: #1e293b;
    border: 1px solid #334155;
    padding: 2px 8px;
    border-radius: 4px;
    font-family: ui-monospace, SFMono-Regular, monospace;
    font-size: 11px;
  }
  .status {
    margin-left: auto;
    color: #38bdf8;
    font-family: ui-monospace, SFMono-Regular, monospace;
    font-size: 11px;
  }
  .upper-split {
    display: flex;
    height: 360px;
    flex-shrink: 0;
    border-bottom: 1px solid #1e293b;
  }
  .pool-pane {
    width: 260px;
    border-right: 1px solid #1e293b;
    background: #0b1120;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .pane-head {
    padding: 6px 8px;
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, monospace;
    background: #1e293b;
    color: #cbd5e1;
  }
  .pool-list {
    flex: 1;
    overflow-y: auto;
    padding: 4px;
    font-size: 11px;
  }
  .pool-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 6px;
    border-radius: 3px;
  }
  .pool-item.active {
    background: #1d4ed8;
  }
  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 2px;
    flex-shrink: 0;
  }
  .preview-pane {
    flex: 1;
    overflow: hidden;
  }
  .timeline-pane {
    flex: 1;
    outline: none;
    overflow: hidden;
  }
</style>
