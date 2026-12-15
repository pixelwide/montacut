<script lang="ts">
  import type { BeatView, ClipView, TrackView, WaveformData } from '../lib/types';
  import { selectLodForZoom } from '../lib/types';

  interface Props {
    tracks: TrackView[];
    clips: ClipView[];
    beats: BeatView[];
    waveforms: Map<string, WaveformData>;
    playheadFrame: number;
    selectedClipIds: string[];
    scrollSec: number;
    zoomPxPerSec: number;
    onSelectClip?: (clipId: string) => void;
    onSeekFrame?: (frame: number) => void;
  }

  let {
    tracks,
    clips,
    beats,
    waveforms,
    playheadFrame,
    selectedClipIds,
    scrollSec,
    zoomPxPerSec,
    onSelectClip,
    onSeekFrame,
  }: Props = $props();

  let laneContainer = $state<HTMLDivElement | null>(null);
  let lastMeasureMs = $state(0);

  const HEADER_W = 140;
  const TRACK_H = 44;

  const TRACK_COLORS: Record<string, string> = {
    trk_v1: '#2563eb',
    trk_v2: '#d97706',
    trk_sub: '#7c3aed',
    trk_a1: '#059669',
    trk_a2: '#0d9488',
    trk_a3: '#0284c7',
    trk_a4: '#4f46e5',
    trk_a5: '#0f766e',
  };

  let sortedTracks = $derived([...tracks].sort((a, b) => a.order - b.order));
  let viewportPx = $derived(laneContainer ? Math.max(400, laneContainer.clientWidth - HEADER_W) : 1160);
  let visStartFrame = $derived(Math.floor(scrollSec * 30) - 30);
  let visEndFrame = $derived(Math.ceil((scrollSec + viewportPx / zoomPxPerSec) * 30) + 30);
  let currentLod = $derived(selectLodForZoom(zoomPxPerSec));
  let selectedSet = $derived(new Set(selectedClipIds));

  let visibleBeats = $derived(
    beats.filter((b) => b.frame >= visStartFrame && b.frame <= visEndFrame).slice(0, 120),
  );

  let visibleClipsByTrack = $derived.by(() => {
    const map = new Map<string, ClipView[]>();
    for (const tr of sortedTracks) map.set(tr.id, []);
    for (const c of clips) {
      if (c.start_frame + c.duration_frames < visStartFrame || c.start_frame > visEndFrame) {
        continue;
      }
      map.get(c.track_id)?.push(c);
    }
    return map;
  });

  export function measureAndDraw(): number {
    const t0 = performance.now();
    // Force layout read on virtualized DOM container to measure real DOM paint commitment
    void laneContainer?.getBoundingClientRect();
    lastMeasureMs = performance.now() - t0;
    return lastMeasureMs;
  }

  export function captureOverviewPng(): string | null {
    if (!laneContainer) return null;
    const rect = laneContainer.getBoundingClientRect();
    const w = Math.max(400, Math.round(rect.width || 1200));
    const h = Math.max(240, Math.round(rect.height || 380));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);
    const blocks = laneContainer.querySelectorAll('.clip-block');
    blocks.forEach((el) => {
      const br = el.getBoundingClientRect();
      const x = br.left - rect.left;
      const y = br.top - rect.top;
      const bw = Math.max(2, br.width);
      const bh = Math.max(4, br.height);
      const bg = getComputedStyle(el).backgroundColor || '#2563eb';
      ctx.fillStyle = bg;
      ctx.fillRect(x, y, bw, bh);
    });
    const px = HEADER_W + (playheadFrame / 30 - scrollSec) * zoomPxPerSec;
    if (px >= HEADER_W && px <= w) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
    return c.toDataURL('image/png');
  }

  function waveformBarHeights(clip: ClipView, widthPx: number): number[] {
    if (!clip.track_id.startsWith('trk_a') || widthPx < 8) return [];
    const wf = waveforms.get(`${clip.asset_id}:${currentLod}`);
    if (!wf || wf.bins === 0) return [];
    const barCount = Math.max(4, Math.min(28, Math.floor(widthPx / 6)));
    const out: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const idx = Math.min(wf.bins - 1, Math.floor((i / barCount) * wf.bins));
      const mn = Math.abs(wf.peaks_i16[idx * 2] ?? 0) / 32768;
      const mx = Math.abs(wf.peaks_i16[idx * 2 + 1] ?? 0) / 32768;
      out.push(Math.max(15, Math.min(100, Math.round(Math.max(mn, mx) * 100))));
    }
    return out;
  }

  function handleLaneClick(ev: MouseEvent) {
    if (!laneContainer) return;
    const rect = laneContainer.getBoundingClientRect();
    const x = ev.clientX - rect.left - HEADER_W;
    if (x < 0) return;
    const f = Math.max(0, Math.round((scrollSec + x / zoomPxPerSec) * 30));
    onSeekFrame?.(f);
  }
</script>

<div class="timeline-dom-wrap" data-renderer="dom">
  <div class="hud-strip">
    <span>Renderer: DOM/CSS Virtualized Pool (8 tracks)</span>
    <span>LOD: {currentLod}</span>
    <span>Zoom: {zoomPxPerSec.toFixed(1)} px/s</span>
    <span>Last layout: {lastMeasureMs.toFixed(2)}ms</span>
  </div>

  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="tracks-viewport" bind:this={laneContainer} onclick={handleLaneClick}>
    <div class="ruler-row">
      <div class="track-header ruler-head">Frame / Beat</div>
      <div class="ruler-lane">
        {#each visibleBeats as beat (beat.frame)}
          <div
            class="beat-tick"
            class:bar={beat.kind === 'Bar'}
            style="left: {(beat.frame / 30 - scrollSec) * zoomPxPerSec}px"
          ></div>
        {/each}
      </div>
    </div>

    {#each sortedTracks as tr (tr.id)}
      {@const laneClips = visibleClipsByTrack.get(tr.id) ?? []}
      <div class="track-row" style="height: {TRACK_H}px">
        <div class="track-header">{tr.name}</div>
        <div class="track-lane">
          {#each laneClips as clip (clip.id)}
            {@const leftPx = (clip.start_frame / 30 - scrollSec) * zoomPxPerSec}
            {@const widthPx = Math.max(2, (clip.duration_frames / 30) * zoomPxPerSec)}
            {@const bars = waveformBarHeights(clip, widthPx)}
            <button
              type="button"
              class="clip-block"
              class:selected={selectedSet.has(clip.id)}
              style="left: {leftPx}px; width: {widthPx}px; background: {TRACK_COLORS[clip.track_id] ?? '#334155'}"
              onclick={(e) => {
                e.stopPropagation();
                onSelectClip?.(clip.id);
              }}
            >
              {#if widthPx > 46}
                <span class="clip-label">
                  {clip.ai_guard ? `[L:${clip.lock}] ` : ''}{clip.id} ({clip.duration_frames}f)
                </span>
              {/if}
              {#if bars.length > 0}
                <div class="wf-bars">
                  {#each bars as pct, i (i)}
                    <span class="wf-bar" style="height: {pct}%"></span>
                  {/each}
                </div>
              {/if}
            </button>
          {/each}
        </div>
      </div>
    {/each}

    <div
      class="playhead-line"
      style="left: {HEADER_W + (playheadFrame / 30 - scrollSec) * zoomPxPerSec}px"
    >
      <span class="playhead-badge">{playheadFrame}</span>
    </div>
  </div>
</div>

<style>
  .timeline-dom-wrap {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    background: #0f172a;
    border-top: 1px solid #334155;
    overflow: hidden;
  }
  .hud-strip {
    display: flex;
    gap: 16px;
    padding: 4px 10px;
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, monospace;
    color: #94a3b8;
    background: #1e293b;
  }
  .tracks-viewport {
    position: relative;
    flex: 1;
    overflow: hidden;
  }
  .ruler-row {
    display: flex;
    height: 26px;
    background: #1e293b;
    border-bottom: 1px solid #334155;
  }
  .ruler-lane {
    position: relative;
    flex: 1;
    overflow: hidden;
  }
  .beat-tick {
    position: absolute;
    top: 14px;
    bottom: 0;
    width: 1px;
    background: #64748b;
  }
  .beat-tick.bar {
    top: 4px;
    background: #facc15;
  }
  .track-row {
    display: flex;
    border-bottom: 1px solid #1e293b;
  }
  .track-header {
    width: 140px;
    flex-shrink: 0;
    background: #1e293b;
    color: #e2e8f0;
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, monospace;
    display: flex;
    align-items: center;
    padding-left: 10px;
    border-right: 1px solid #334155;
    z-index: 2;
  }
  .track-lane {
    position: relative;
    flex: 1;
    overflow: hidden;
  }
  .clip-block {
    position: absolute;
    top: 4px;
    bottom: 4px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 3px;
    padding: 2px 4px;
    color: #f8fafc;
    font-size: 10px;
    font-family: ui-monospace, SFMono-Regular, monospace;
    text-align: left;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .clip-block.selected {
    outline: 2px solid #fef08a;
  }
  .clip-label {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .wf-bars {
    display: flex;
    align-items: center;
    gap: 1px;
    height: 14px;
  }
  .wf-bar {
    flex: 1;
    background: rgba(226, 232, 240, 0.72);
    min-width: 1px;
  }
  .playhead-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: #ef4444;
    pointer-events: none;
    z-index: 4;
  }
  .playhead-badge {
    position: absolute;
    top: 2px;
    left: -26px;
    width: 52px;
    text-align: center;
    background: #ef4444;
    color: #fff;
    font-size: 10px;
    font-weight: 700;
    font-family: ui-monospace, SFMono-Regular, monospace;
  }
</style>
