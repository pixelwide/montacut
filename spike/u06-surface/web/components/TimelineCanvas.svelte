<script lang="ts">
  import { onMount } from 'svelte';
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

  let canvasEl: HTMLCanvasElement | null = null;
  let lastPaintMs = $state(0);

  const HEADER_W = 140;
  const RULER_H = 26;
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

  export function measureAndDraw(): number {
    if (!canvasEl) return 0;
    const t0 = performance.now();
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvasEl.clientWidth || 1200;
    const cssH = canvasEl.clientHeight || (RULER_H + tracks.length * TRACK_H + 10);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
    }

    const ctx = canvasEl.getContext('2d');
    if (!ctx) return 0;
    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, cssW, cssH);

    const viewSecSpan = Math.max(1, (cssW - HEADER_W) / zoomPxPerSec);
    const visStartFrame = Math.floor(scrollSec * 30) - 30;
    const visEndFrame = Math.ceil((scrollSec + viewSecSpan) * 30) + 30;
    const currentLod = selectLodForZoom(zoomPxPerSec);

    const trackRowMap = new Map<string, number>();
    const sortedTracks = [...tracks].sort((a, b) => a.order - b.order);
    sortedTracks.forEach((tr, idx) => {
      trackRowMap.set(tr.id, idx);
      const y = RULER_H + idx * TRACK_H;
      ctx.fillStyle = idx % 2 === 0 ? '#111827' : '#0b1120';
      ctx.fillRect(0, y, cssW, TRACK_H);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y + TRACK_H);
      ctx.lineTo(cssW, y + TRACK_H);
      ctx.stroke();

      // Track header
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, y, HEADER_W, TRACK_H - 1);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(tr.name, 10, y + 26);
    });

    // Ruler & Beat ticks
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(HEADER_W, 0, cssW - HEADER_W, RULER_H);
    ctx.strokeStyle = '#475569';
    for (const beat of beats) {
      if (beat.frame < visStartFrame || beat.frame > visEndFrame) continue;
      const bx = HEADER_W + ((beat.frame / 30 - scrollSec) * zoomPxPerSec);
      if (bx < HEADER_W || bx > cssW) continue;
      ctx.strokeStyle = beat.kind === 'Bar' ? '#facc15' : '#64748b';
      ctx.beginPath();
      ctx.moveTo(bx, beat.kind === 'Bar' ? 4 : 14);
      ctx.lineTo(bx, RULER_H);
      ctx.stroke();
    }

    // Virtualized clips
    ctx.save();
    ctx.beginPath();
    ctx.rect(HEADER_W, RULER_H, cssW - HEADER_W, cssH - RULER_H);
    ctx.clip();

    const selectedSet = new Set(selectedClipIds);
    for (const c of clips) {
      const cEnd = c.start_frame + c.duration_frames;
      if (cEnd < visStartFrame || c.start_frame > visEndFrame) continue;
      const row = trackRowMap.get(c.track_id);
      if (row === undefined) continue;

      const x = HEADER_W + ((c.start_frame / 30 - scrollSec) * zoomPxPerSec);
      const w = Math.max(2, (c.duration_frames / 30) * zoomPxPerSec);
      const y = RULER_H + row * TRACK_H + 4;
      const h = TRACK_H - 8;

      ctx.fillStyle = TRACK_COLORS[c.track_id] ?? '#334155';
      ctx.fillRect(x, y, w, h);

      if (selectedSet.has(c.id)) {
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, Math.max(1, w - 2), h - 2);
      }

      // Draw U05 .wfpeaks waveform on audio tracks cleanly (capped bars per visible px)
      if (c.track_id.startsWith('trk_a') && w >= 6) {
        const wf = waveforms.get(`${c.asset_id}:${currentLod}`);
        if (wf && wf.peaks_i16.length >= 2) {
          const binsCount = wf.bins;
          const midY = y + h * 0.55;
          const ampH = h * 0.36;
          const samplesPerStep = Math.max(1, Math.ceil(binsCount / Math.max(8, Math.min(w, 200))));
          ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
          const barCount = Math.max(1, Math.floor(Math.min(w, 120)));
          const barW = w / barCount;
          for (let b = 0; b < barCount; b++) {
            const binIdx = Math.min(
              binsCount - 1,
              Math.floor((b / barCount) * binsCount),
            );
            const mn = wf.peaks_i16[binIdx * 2] / 32768;
            const mx = wf.peaks_i16[binIdx * 2 + 1] / 32768;
            const peak = Math.max(Math.abs(mn), Math.abs(mx));
            const bh = Math.max(2, peak * ampH * 2);
            ctx.fillRect(x + b * barW, midY - bh / 2, Math.max(1, barW - 0.5), bh);
            void samplesPerStep;
          }
        }
      }

      if (w > 46) {
        ctx.fillStyle = '#f8fafc';
        ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
        const badge = c.ai_guard ? `[L:${c.lock}] ` : '';
        ctx.fillText(`${badge}${c.id} (${c.duration_frames}f)`, x + 4, y + 13);
      }
    }

    // Playhead
    const px = HEADER_W + ((playheadFrame / 30 - scrollSec) * zoomPxPerSec);
    if (px >= HEADER_W && px <= cssW) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, cssH);
      ctx.stroke();

      ctx.fillStyle = '#ef4444';
      ctx.fillRect(px - 28, 2, 56, 16);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(`${playheadFrame}`, px - 22, 13);
    }

    ctx.restore();
    ctx.restore();
    lastPaintMs = performance.now() - t0;
    return lastPaintMs;
  }

  $effect(() => {
    void tracks;
    void clips;
    void beats;
    void waveforms;
    void playheadFrame;
    void selectedClipIds;
    void scrollSec;
    void zoomPxPerSec;
    measureAndDraw();
  });

  onMount(() => {
    measureAndDraw();
  });

  function handleCanvasClick(ev: MouseEvent) {
    if (!canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    if (x < HEADER_W) return;
    const clickedFrame = Math.max(0, Math.round((scrollSec + (x - HEADER_W) / zoomPxPerSec) * 30));
    if (y <= RULER_H) {
      onSeekFrame?.(clickedFrame);
      return;
    }
    const row = Math.floor((y - RULER_H) / TRACK_H);
    const sorted = [...tracks].sort((a, b) => a.order - b.order);
    const tr = sorted[row];
    if (!tr) return;
    const hit = clips.find(
      (c) =>
        c.track_id === tr.id &&
        clickedFrame >= c.start_frame &&
        clickedFrame < c.start_frame + c.duration_frames,
    );
    if (hit) {
      onSelectClip?.(hit.id);
    } else {
      onSeekFrame?.(clickedFrame);
    }
  }
</script>

<div class="timeline-canvas-wrap" data-renderer="canvas">
  <div class="hud-strip">
    <span>Renderer: Canvas2D Virtualized (8 tracks)</span>
    <span>LOD: {selectLodForZoom(zoomPxPerSec)}</span>
    <span>Zoom: {zoomPxPerSec.toFixed(1)} px/s</span>
    <span>Last paint: {lastPaintMs.toFixed(2)}ms</span>
  </div>
  <canvas
    bind:this={canvasEl}
    class="timeline-canvas"
    onclick={handleCanvasClick}
  ></canvas>
</div>

<style>
  .timeline-canvas-wrap {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    background: #0f172a;
    border-top: 1px solid #334155;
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
  .timeline-canvas {
    width: 100%;
    flex: 1;
    display: block;
    cursor: crosshair;
  }
</style>
