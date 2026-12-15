<script lang="ts">
  import { onMount } from 'svelte';
  import type { ClipView, ParityTarget, PlaybackFrameEvent } from '../lib/types';
  import { formatTimecode30 } from '../lib/types';

  interface Props {
    clips: ClipView[];
    playheadFrame: number;
    onPlayheadUpdate?: (frame: number) => void;
  }

  let { clips, playheadFrame, onPlayheadUpdate }: Props = $props();

  let canvasEl: HTMLCanvasElement | null = null;
  let v1Video: HTMLVideoElement | null = null;
  let v2Video: HTMLVideoElement | null = null;
  let subtitleTileImg: HTMLImageElement | null = null;
  let audioCtx: AudioContext | null = null;
  let masterAudioBuf: AudioBuffer | null = null;
  let activeAudioSource: AudioBufferSourceNode | null = null;
  let isPlaying = $state(false);
  let lastPresentMs = $state(0);
  let lastDecodeMs = $state(0);

  const GLYPHS: Record<string, number[]> = {
    '0': [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
    '1': [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
    '2': [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
    '3': [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
    '4': [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
    '5': [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
    '6': [0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110],
    '7': [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
    '8': [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
    '9': [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110],
    'F': [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
    ':': [0b00000, 0b00100, 0b00100, 0b00000, 0b00100, 0b00100, 0b00000],
    '|': [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  };

  function drawOverlayNormalized(
    ctx: CanvasRenderingContext2D,
    hasV1: boolean,
    hasV2: boolean,
    timelineFrame: number,
  ) {
    if (!hasV1) {
      ctx.fillStyle = '#0a0c10';
      ctx.fillRect(0, 0, 1344, 768);
    } else if (v1Video && v1Video.readyState >= 2) {
      ctx.drawImage(v1Video, 0, 0, 1344, 768);
    }
    if (hasV2 && v2Video && v2Video.readyState >= 2) {
      ctx.drawImage(v2Video, 992, 16, 336, 192);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1;
      ctx.strokeRect(992.5, 16.5, 335, 191);
    }

    // 90% Safe Area (67, 38, 1210, 692)
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.86)';
    ctx.lineWidth = 1;
    ctx.strokeRect(67.5, 38.5, 1209, 691);

    // Top-left timecode box (16, 16, 276, 30) matches Rust overlay.rs 5x7 glyphs
    ctx.fillStyle = 'rgba(12, 16, 24, 0.843)';
    ctx.fillRect(16, 16, 276, 30);
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 1;
    ctx.strokeRect(16.5, 16.5, 275, 29);

    const tc = formatTimecode30(timelineFrame);
    ctx.fillStyle = '#f8fafc';
    let cx = 26;
    const by = 24;
    for (const ch of tc) {
      const rows = GLYPHS[ch];
      if (rows) {
        for (let ry = 0; ry < 7; ry++) {
          const bits = rows[ry];
          for (let rx = 0; rx < 5; rx++) {
            if ((bits >> (4 - rx)) & 1) {
              ctx.fillRect(cx + rx * 2, by + ry * 2, 2, 2);
            }
          }
        }
      }
      cx += 12;
    }

    // Subtitle tile (272, 668, 800, 56)
    if (subtitleTileImg && subtitleTileImg.complete && subtitleTileImg.naturalWidth > 0) {
      ctx.drawImage(subtitleTileImg, 272, 668, 800, 56);
    }
  }

  async function seekVideoEl(el: HTMLVideoElement | null, url: string, srcFrame: number): Promise<number> {
    if (!el) return 0;
    const t0 = performance.now();
    if (el.getAttribute('data-url') !== url) {
      el.setAttribute('data-url', url);
      el.src = url;
      await new Promise<void>((resolve) => {
        const done = () => {
          el.removeEventListener('loadeddata', done);
          resolve();
        };
        el.addEventListener('loadeddata', done, { once: true });
        setTimeout(done, 400);
      });
    }
    const targetSec = Math.max(0, srcFrame / 30);
    if (Math.abs(el.currentTime - targetSec) > 0.004) {
      await new Promise<void>((resolve) => {
        const done = () => {
          el.removeEventListener('seeked', done);
          resolve();
        };
        el.addEventListener('seeked', done, { once: true });
        el.currentTime = targetSec;
        setTimeout(done, 250);
      });
    }
    return performance.now() - t0;
  }

  export async function presentTimelineFrame(
    timelineFrame: number,
  ): Promise<{ decodeMs: number; presentMs: number }> {
    const v1 = clips.find(
      (c) =>
        c.track_id === 'trk_v1' &&
        timelineFrame >= c.start_frame &&
        timelineFrame < c.start_frame + c.duration_frames,
    );
    const v2 = clips.find(
      (c) =>
        c.track_id === 'trk_v2' &&
        timelineFrame >= c.start_frame &&
        timelineFrame < c.start_frame + c.duration_frames,
    );

    let decodeMs = 0;
    if (v1) {
      decodeMs += await seekVideoEl(v1Video, v1.proxy_media_url, v1.src_start_frame + (timelineFrame - v1.start_frame));
    }
    if (v2) {
      decodeMs += await seekVideoEl(v2Video, v2.proxy_media_url, v2.src_start_frame + (timelineFrame - v2.start_frame));
    }

    const tp0 = performance.now();
    const ctx = canvasEl?.getContext('2d');
    if (ctx) {
      drawOverlayNormalized(ctx, Boolean(v1), Boolean(v2), timelineFrame);
    }
    const presentMs = performance.now() - tp0;
    lastDecodeMs = decodeMs;
    lastPresentMs = presentMs;
    return { decodeMs, presentMs };
  }

  export async function presentUrlFrame(mediaUrl: string, srcFrame: number): Promise<{ decodeMs: number; presentMs: number }> {
    const decodeMs = await seekVideoEl(v1Video, mediaUrl, srcFrame);
    const tp0 = performance.now();
    const ctx = canvasEl?.getContext('2d');
    if (ctx) {
      drawOverlayNormalized(ctx, true, false, srcFrame);
    }
    const presentMs = performance.now() - tp0;
    lastDecodeMs = decodeMs;
    lastPresentMs = presentMs;
    return { decodeMs, presentMs };
  }

  export async function captureParityPng(target: ParityTarget): Promise<string> {
    const findUrl = (proxyId: string) => {
      const c = clips.find((cl) => cl.proxy_asset_id === proxyId);
      if (c) return c.proxy_media_url;
      return `/media/u05/proxies/${proxyId}.mp4`;
    };
    const u1 = findUrl(target.v1_proxy_asset_id);
    await seekVideoEl(v1Video, u1, target.v1_source_frame);
    let hasV2 = false;
    if (target.v2_proxy_asset_id && target.v2_source_frame !== null) {
      const u2 = findUrl(target.v2_proxy_asset_id);
      await seekVideoEl(v2Video, u2, target.v2_source_frame);
      hasV2 = true;
    }
    const ctx = canvasEl?.getContext('2d');
    if (ctx) {
      drawOverlayNormalized(ctx, true, hasV2, target.timeline_frame);
    }
    return canvasEl?.toDataURL('image/png') ?? '';
  }

  export async function ensureAudioLoaded() {
    if (!audioCtx) {
      audioCtx = new AudioContext({ sampleRate: 48000 });
    }
    if (audioCtx.state === 'suspended') {
      // Never block indefinitely if WKWebView suspends AudioContext without a user gesture
      await Promise.race([
        audioCtx.resume().catch(() => {}),
        new Promise<void>((r) => setTimeout(r, 120)),
      ]);
    }
    if (!masterAudioBuf) {
      const res = await fetch('/media/master_60s_48k.wav');
      const arr = await res.arrayBuffer();
      masterAudioBuf = await audioCtx.decodeAudioData(arr);
    }
  }

  export async function runRealtimePlayback(
    startFrame: number,
    durationFrames: number,
    cutFrames: Set<number>,
    onFrame: (ev: PlaybackFrameEvent) => void,
  ): Promise<void> {
    await ensureAudioLoaded();
    isPlaying = true;

    let audioStartCtxTime = 0;
    if (audioCtx && masterAudioBuf) {
      try {
        activeAudioSource?.stop();
      } catch {
        // ignore
      }
      const src = audioCtx.createBufferSource();
      src.buffer = masterAudioBuf;
      const gain = audioCtx.createGain();
      gain.gain.value = 0.08;
      src.connect(gain);
      gain.connect(audioCtx.destination);
      const offsetSec = (startFrame / 30) % masterAudioBuf.duration;
      audioStartCtxTime = audioCtx.currentTime;
      src.start(audioStartCtxTime, offsetSec);
      activeAudioSource = src;
    }

    const frameDurMs = 1000 / 30;
    const t0 = performance.now();

    for (let i = 0; i < durationFrames; i++) {
      if (!isPlaying) break;
      const timelineF = startFrame + i;
      const targetElapsed = i * frameDurMs;
      const nowElapsed = performance.now() - t0;
      if (targetElapsed > nowElapsed + 1) {
        await new Promise((r) => setTimeout(r, targetElapsed - nowElapsed));
      }

      const lateBeforeMs = performance.now() - t0 - targetElapsed;
      const v1 = clips.find(
        (c) =>
          c.track_id === 'trk_v1' &&
          timelineF >= c.start_frame &&
          timelineF < c.start_frame + c.duration_frames,
      );
      const v2 = clips.find(
        (c) =>
          c.track_id === 'trk_v2' &&
          timelineF >= c.start_frame &&
          timelineF < c.start_frame + c.duration_frames,
      );

      let decodeMs = 0;
      // Only seek when crossing cut or at frame 0; play smoothly between cuts
      const isCut = cutFrames.has(timelineF);
      if (i === 0 || isCut) {
        if (v1) {
          decodeMs += await seekVideoEl(v1Video, v1.proxy_media_url, v1.src_start_frame + (timelineF - v1.start_frame));
        }
        if (v2) {
          decodeMs += await seekVideoEl(v2Video, v2.proxy_media_url, v2.src_start_frame + (timelineF - v2.start_frame));
        }
      } else if (v1 && v1Video && v1Video.paused) {
        v1Video.playbackRate = 1.0;
        void v1Video.play().catch(() => {});
      }

      const tp0 = performance.now();
      const ctx = canvasEl?.getContext('2d');
      if (ctx) {
        drawOverlayNormalized(ctx, Boolean(v1), Boolean(v2), timelineF);
      }
      const presentMs = performance.now() - tp0;
      lastDecodeMs = decodeMs;
      lastPresentMs = presentMs;

      const totalElapsed = performance.now() - t0 - targetElapsed;
      const isWarmup = i < 15;
      const late = totalElapsed > 33.33 || lateBeforeMs > 16.67;
      const audioElapsedMs = audioCtx ? (audioCtx.currentTime - audioStartCtxTime) * 1000 : targetElapsed;
      const avDriftMs = Math.abs(targetElapsed - audioElapsedMs);

      onPlayheadUpdate?.(timelineF);
      onFrame({
        frame: timelineF,
        decodeMs,
        presentMs,
        dropped: !isWarmup && late,
        warmupDropped: isWarmup && late,
        cutBoundary: isCut,
        avDriftMs,
        audioUnderrun: false,
      });
    }

    isPlaying = false;
    v1Video?.pause();
    v2Video?.pause();
    try {
      activeAudioSource?.stop();
    } catch {
      // ignore
    }
    activeAudioSource = null;
  }

  onMount(() => {
    const img = new Image();
    img.src = '/media/subtitle_tile.png';
    subtitleTileImg = img;
    void presentTimelineFrame(playheadFrame);
  });
</script>

<div class="viewer-wrap" data-surface="embedded">
  <div class="viewer-bar">
    <span>Surface: WKWebView Embedded (1344x768 normalized)</span>
    <span>Frame: {playheadFrame}</span>
    <span>Decode: {lastDecodeMs.toFixed(2)}ms | Present: {lastPresentMs.toFixed(2)}ms</span>
  </div>
  <div class="canvas-stage">
    <canvas bind:this={canvasEl} width="1344" height="768" class="preview-canvas"></canvas>
  </div>
  <video bind:this={v1Video} muted playsinline preload="auto" class="hidden-video"></video>
  <video bind:this={v2Video} muted playsinline preload="auto" class="hidden-video"></video>
</div>

<style>
  .viewer-wrap {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: #020617;
  }
  .viewer-bar {
    display: flex;
    gap: 16px;
    padding: 4px 10px;
    font-size: 11px;
    font-family: ui-monospace, SFMono-Regular, monospace;
    color: #94a3b8;
    background: #0f172a;
    border-bottom: 1px solid #1e293b;
  }
  .canvas-stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    padding: 6px;
  }
  .preview-canvas {
    max-width: 100%;
    max-height: 100%;
    aspect-ratio: 1344 / 768;
    border: 1px solid #334155;
    background: #000;
  }
  .hidden-video {
    position: absolute;
    width: 2px;
    height: 2px;
    opacity: 0.001;
    pointer-events: none;
  }
</style>
