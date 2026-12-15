<script lang="ts">
  interface Props {
    playheadFrame: number;
    lastPresentMs: number;
    lastDecodeMs: number;
    lastSyncIpcMs: number;
    avDriftMs: number;
  }

  let { playheadFrame, lastPresentMs, lastDecodeMs, lastSyncIpcMs, avDriftMs }: Props = $props();
</script>

<div class="detached-panel" data-surface="detached">
  <div class="title">Surface: Detached Native Metal Preview Window (CAMetalLayer + CoreAudio 48kHz)</div>
  <div class="grid">
    <div><span class="k">Playhead</span><span class="v">{playheadFrame}f</span></div>
    <div><span class="k">Decode</span><span class="v">{lastDecodeMs.toFixed(2)} ms</span></div>
    <div><span class="k">Metal Present</span><span class="v">{lastPresentMs.toFixed(2)} ms</span></div>
    <div><span class="k">Sync IPC</span><span class="v">{lastSyncIpcMs.toFixed(2)} ms</span></div>
    <div><span class="k">A/V Drift</span><span class="v">{avDriftMs.toFixed(2)} ms</span></div>
    <div><span class="k">Geometry</span><span class="v">1344x768 Normalized</span></div>
  </div>
</div>

<style>
  .detached-panel {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 12px;
    height: 100%;
    padding: 16px;
    background: #020617;
    color: #e2e8f0;
    font-family: ui-monospace, SFMono-Regular, monospace;
  }
  .title {
    font-size: 13px;
    font-weight: 700;
    color: #38bdf8;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(150px, 1fr));
    gap: 10px;
  }
  .grid > div {
    background: #0f172a;
    border: 1px solid #1e293b;
    padding: 8px 10px;
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .k {
    font-size: 10px;
    color: #94a3b8;
  }
  .v {
    font-size: 13px;
    font-weight: 600;
  }
</style>
