<script lang="ts">
  import { fetchWaveformLod } from '../../lib/editor/api';
  import {
    computeZoomAnchorScroll,
    formatTimecode,
    fpsToFloat,
    frameToX,
    makeRationalTime,
    makeTimeRange,
    selectWaveformLod,
    sliceAudioWaveformBins,
    snapFrame,
    xToFrame,
  } from '../../lib/editor/timelineMath';
  import type {
    ImpactPlan,
    JsonClip,
    JsonFps,
    JsonProject,
    JsonTrack,
    SnapTarget,
    ToolMode,
  } from '../../lib/editor/types';

  interface Props {
    project: JsonProject;
    playheadFrame: number;
    inFrame: number | null;
    outFrame: number | null;
    selectedClipIds: string[];
    selectedTrackId: string | null;
    snapEnabled: boolean;
    snapToleranceFrames: number;
    toolMode: ToolMode;
    pxPerSec: number;
    scrollPx: number;
    focusRef: HTMLDivElement | null;
    onSeek: (frame: number) => void;
    onSelectClips: (ids: string[]) => void;
    onSelectTrack: (trackId: string) => void;
    onSelectSubtitle: (subId: string) => void;
    onSelectBeat: (beatId: string) => void;
    onZoomScrollChange: (pxPerSec: number, scrollPx: number) => void;
    onPointerIntent: (intent: unknown) => void;
    onCommand: (cmd: unknown) => void;
    onPreviewImpact: (cmd: unknown) => Promise<ImpactPlan>;
    onDragDraftUpdate: (clipId: string | null, targetFrame: number | null) => void;
    onToolModeChange: (mode: ToolMode) => void;
    onToggleSnap: () => void;
  }

  let {
    project,
    playheadFrame,
    inFrame,
    outFrame,
    selectedClipIds,
    selectedTrackId,
    snapEnabled,
    snapToleranceFrames,
    toolMode,
    pxPerSec,
    scrollPx,
    focusRef = $bindable<HTMLDivElement | null>(null),
    onSeek,
    onSelectClips,
    onSelectTrack,
    onSelectSubtitle,
    onSelectBeat,
    onZoomScrollChange,
    onPointerIntent,
    onCommand,
    onPreviewImpact,
    onDragDraftUpdate,
    onToolModeChange,
    onToggleSnap,
  }: Props = $props();

  let viewportWidthPx = $state(960);
  let scrubbing = $state(false);
  let waveformPeaks = $state<Record<string, Array<[number, number]>>>({});

  // Magnetic toggle preview state (DR-01 explicit confirmation)
  let magneticPreview = $state<{
    trackId: string;
    nextEnabled: boolean;
    plan: ImpactPlan;
  } | null>(null);

  // Edge / Roll drag state
  let dragState = $state<
    | {
        mode: 'edge';
        clipId: string;
        edge: 'Start' | 'End';
        rawFrame: number;
        snappedFrame: number;
        snapTargetId: string | null;
        startX: number;
        origFrame: number;
      }
    | {
        mode: 'roll';
        leftClipId: string;
        rightClipId: string;
        rawFrame: number;
        snappedFrame: number;
        snapTargetId: string | null;
        startX: number;
        origFrame: number;
      }
    | null
  >(null);

  const fps: JsonFps = $derived(project.timeline.sequence.fps);
  const fpsVal = $derived(fpsToFloat(fps));
  const totalFrames = $derived(Math.max(1, project.timeline.sequence.target_duration.num));
  const currentLod = $derived(selectWaveformLod(pxPerSec));
  const sortedTracks = $derived(
    [...project.timeline.tracks].sort((a, b) => a.order - b.order)
  );

  // Visible viewport window + 1-screen buffer for 500-cut DOM virtualization (U07-SC03)
  const visibleWindow = $derived.by(() => {
    const startF = Math.max(0, xToFrame(-viewportWidthPx, pxPerSec, fps, scrollPx));
    const endF = Math.min(totalFrames, xToFrame(viewportWidthPx * 2, pxPerSec, fps, scrollPx));
    return { startF, endF };
  });

  const snapTargets: SnapTarget[] = $derived.by(() => {
    const targets: SnapTarget[] = [
      { target_id: 'playhead', time: makeRationalTime(playheadFrame, fps) },
    ];
    for (const c of project.timeline.clips) {
      if (c.tl_range.end.num >= visibleWindow.startF && c.tl_range.start.num <= visibleWindow.endF) {
        targets.push({ target_id: `${c.clip_id}:start`, time: c.tl_range.start });
        targets.push({ target_id: `${c.clip_id}:end`, time: c.tl_range.end });
      }
    }
    for (const b of project.timeline.markers.beats) {
      targets.push({ target_id: `beat:${b.beat_id}`, time: b.time });
    }
    for (const a of project.timeline.markers.vocal_sync_anchors) {
      targets.push({ target_id: `anchor:${a.anchor_id}`, time: a.song_time });
    }
    for (const r of project.timeline.markers.reversal_points) {
      targets.push({ target_id: `rev:${r.point_id}`, time: r.first_frame_time });
    }
    return targets;
  });

  function clipLockStrength(clip: JsonClip): 'HARD_LOCK' | 'AI_GUARD' | null {
    let found: 'HARD_LOCK' | 'AI_GUARD' | null = null;
    for (const l of project.lock_table) {
      const hitClip = l.scope.clip_ids.includes(clip.clip_id);
      const hitRange =
        l.scope.track_ids.includes(clip.track_id) &&
        l.scope.tl_range.start.num < clip.tl_range.end.num &&
        l.scope.tl_range.end.num > clip.tl_range.start.num;
      if (hitClip || hitRange) {
        if (l.strength === 'HARD_LOCK') return 'HARD_LOCK';
        found = 'AI_GUARD';
      }
    }
    return found;
  }

  function isGuideTrack(t: JsonTrack): boolean {
    return t.kind === 'audio_vocal_guide' || t.kind === 'audio_mr_guide';
  }

  function visibleClipsForTrack(trackId: string): JsonClip[] {
    return project.timeline.clips.filter(
      (c) =>
        c.track_id === trackId &&
        c.tl_range.end.num >= visibleWindow.startF &&
        c.tl_range.start.num <= visibleWindow.endF
    );
  }

  function adjacentRightClip(clip: JsonClip): JsonClip | null {
    return (
      project.timeline.clips.find(
        (c) =>
          c.track_id === clip.track_id &&
          c.clip_id !== clip.clip_id &&
          c.tl_range.start.num === clip.tl_range.end.num
      ) ?? null
    );
  }

  // Lazy waveform fetch per visible audio clip & active zoom LOD
  $effect(() => {
    const lod = currentLod;
    const sr = project.timeline.sequence.audio_sample_rate || 48000;
    for (const track of sortedTracks) {
      if (!track.kind.startsWith('audio')) continue;
      for (const clip of visibleClipsForTrack(track.track_id)) {
        const key = `${clip.clip_id}:${lod}`;
        if (waveformPeaks[key]) continue;
        const { startBin, count } = sliceAudioWaveformBins({
          srcStartFrame: clip.src_range.start.num,
          srcEndFrame: clip.src_range.end.num,
          fps,
          sampleRate: sr,
          lodSamplesPerBin: lod,
        });
        const clampedCount = Math.min(240, count);
        fetchWaveformLod({
          asset_id: clip.asset_id,
          lod,
          start_bin: startBin,
          count: clampedCount,
        })
          .then((resp) => {
            waveformPeaks = { ...waveformPeaks, [key]: resp.bins };
          })
          .catch(() => {
            waveformPeaks = { ...waveformPeaks, [key]: [] };
          });
      }
    }
  });

  export function cancelActiveDrag(): boolean {
    if (!dragState) return false;
    dragState = null;
    onDragDraftUpdate(null, null);
    return true;
  }

  function startEdgeDrag(ev: PointerEvent, clip: JsonClip, edge: 'Start' | 'End') {
    ev.stopPropagation();
    const origFrame = edge === 'Start' ? clip.tl_range.start.num : clip.tl_range.end.num;
    dragState = {
      mode: 'edge',
      clipId: clip.clip_id,
      edge,
      rawFrame: origFrame,
      snappedFrame: origFrame,
      snapTargetId: null,
      startX: ev.clientX,
      origFrame,
    };
    onDragDraftUpdate(clip.clip_id, origFrame);
  }

  function startRollDrag(ev: PointerEvent, leftClip: JsonClip, rightClip: JsonClip) {
    ev.stopPropagation();
    const origFrame = leftClip.tl_range.end.num;
    dragState = {
      mode: 'roll',
      leftClipId: leftClip.clip_id,
      rightClipId: rightClip.clip_id,
      rawFrame: origFrame,
      snappedFrame: origFrame,
      snapTargetId: null,
      startX: ev.clientX,
      origFrame,
    };
    onDragDraftUpdate(leftClip.clip_id, origFrame);
  }

  function handleWindowPointerMove(ev: PointerEvent) {
    if (scrubbing && focusRef) {
      const rect = focusRef.getBoundingClientRect();
      const relX = ev.clientX - rect.left - 190;
      const frame = Math.max(0, Math.min(totalFrames, xToFrame(relX, pxPerSec, fps, scrollPx)));
      onSeek(frame);
    }
    if (!dragState) return;
    const dx = ev.clientX - dragState.startX;
    const dFrames = Math.round((dx / Math.max(1, pxPerSec)) * fpsVal);
    const raw = Math.max(0, Math.min(totalFrames, dragState.origFrame + dFrames));
    const snap = snapFrame(raw, snapTargets, snapToleranceFrames, snapEnabled);
    dragState = {
      ...dragState,
      rawFrame: raw,
      snappedFrame: snap.frame,
      snapTargetId: snap.targetId,
    };
    onDragDraftUpdate(
      dragState.mode === 'edge' ? dragState.clipId : dragState.leftClipId,
      snap.frame
    );
  }

  function handleWindowPointerUp() {
    scrubbing = false;
    if (!dragState) return;
    const finished = dragState;
    dragState = null;
    onDragDraftUpdate(null, null);
    if (finished.snappedFrame === finished.origFrame) return;

    if (finished.mode === 'edge') {
      onPointerIntent({
        DragEdge: {
          clip_id: finished.clipId,
          edge: finished.edge,
          target_time: makeRationalTime(finished.snappedFrame, fps),
          ripple: false,
          snap_targets: snapTargets,
        },
      });
    } else {
      onPointerIntent({
        DragRoll: {
          left_clip_id: finished.leftClipId,
          right_clip_id: finished.rightClipId,
          target_time: makeRationalTime(finished.snappedFrame, fps),
          snap_targets: snapTargets,
        },
      });
    }
  }

  function handleClipClick(ev: MouseEvent, clip: JsonClip) {
    ev.stopPropagation();
    onSelectTrack(clip.track_id);
    if (toolMode === 'razor' && focusRef) {
      const rect = focusRef.getBoundingClientRect();
      const relX = ev.clientX - rect.left - 190;
      const rawFrame = Math.max(
        clip.tl_range.start.num + 1,
        Math.min(clip.tl_range.end.num - 1, xToFrame(relX, pxPerSec, fps, scrollPx))
      );
      onPointerIntent({
        RazorClick: {
          track_id: clip.track_id,
          clip_id: clip.clip_id,
          target_time: makeRationalTime(rawFrame, fps),
          left_clip_id: `${clip.clip_id}_l_${Date.now().toString(36)}`,
          right_clip_id: `${clip.clip_id}_r_${Date.now().toString(36)}`,
          snap_targets: snapTargets,
        },
      });
      return;
    }

    if (ev.shiftKey) {
      const next = selectedClipIds.includes(clip.clip_id)
        ? selectedClipIds.filter((id) => id !== clip.clip_id)
        : [...selectedClipIds, clip.clip_id];
      onSelectClips(next);
    } else {
      onSelectClips([clip.clip_id]);
    }
  }

  function handleTrackDrop(ev: DragEvent, track: JsonTrack) {
    ev.preventDefault();
    const rawJson = ev.dataTransfer?.getData('application/montacut-asset');
    if (!rawJson || !focusRef) return;
    try {
      const parsed = JSON.parse(rawJson) as {
        asset_id: string;
        role: string;
        src_start: number;
        src_end: number;
      };
      const rect = focusRef.getBoundingClientRect();
      const relX = ev.clientX - rect.left - 190;
      const dropFrame = Math.max(0, xToFrame(relX, pxPerSec, fps, scrollPx));
      const snap = snapFrame(dropFrame, snapTargets, snapToleranceFrames, snapEnabled);
      const dur = Math.max(1, parsed.src_end - parsed.src_start);
      onPointerIntent({
        DropAssetOverwrite: {
          track_id: track.track_id,
          target_time: makeRationalTime(snap.frame, fps),
          duration: makeRationalTime(dur, fps),
          asset_id: parsed.asset_id,
          src_range: makeTimeRange(parsed.src_start, parsed.src_end, fps),
          new_clip_id: `clp_drop_${Date.now().toString(36)}`,
          role_hint: parsed.role,
          snap_targets: snapTargets,
        },
      });
    } catch {
      // ignore invalid drag data
    }
  }

  function handleWheel(ev: WheelEvent) {
    if (ev.metaKey || ev.ctrlKey) {
      ev.preventDefault();
      const factor = ev.deltaY < 0 ? 1.15 : 0.87;
      const next = computeZoomAnchorScroll({
        oldPxPerSec: pxPerSec,
        newPxPerSec: pxPerSec * factor,
        oldScrollPx: scrollPx,
        anchorFrame: playheadFrame,
        fps,
        viewportWidthPx,
        maxDurationFrames: totalFrames,
      });
      onZoomScrollChange(next.pxPerSec, next.scrollPx);
      return;
    }
    const deltaX = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
    const maxScroll = Math.max(0, (totalFrames / fpsVal) * pxPerSec - viewportWidthPx * 0.4);
    onZoomScrollChange(pxPerSec, Math.max(0, Math.min(maxScroll, scrollPx + deltaX)));
  }

  async function requestMagneticToggle(track: JsonTrack) {
    const nextEnabled = !track.magnetic_mode;
    const cmd = { SetTrackMagneticMode: { track_id: track.track_id, enabled: nextEnabled } };
    const plan = await onPreviewImpact(cmd);
    magneticPreview = { trackId: track.track_id, nextEnabled, plan };
  }

  function confirmMagneticToggle() {
    if (!magneticPreview) return;
    onCommand({
      SetTrackMagneticMode: {
        track_id: magneticPreview.trackId,
        enabled: magneticPreview.nextEnabled,
      },
    });
    magneticPreview = null;
  }

  function rulerTicks(): number[] {
    const stepFrames = Math.max(
      15,
      Math.round((fpsVal * (pxPerSec < 25 ? 5 : pxPerSec < 80 ? 2 : 1)))
    );
    const first = Math.floor(visibleWindow.startF / stepFrames) * stepFrames;
    const ticks: number[] = [];
    for (let f = Math.max(0, first); f <= visibleWindow.endF; f += stepFrames) {
      ticks.push(f);
    }
    return ticks;
  }
</script>

<svelte:window onpointermove={handleWindowPointerMove} onpointerup={handleWindowPointerUp} />

<section class="timeline-shell" data-testid="timeline-panel">
  <div class="tl-toolbar">
    <div class="tool-group">
      <button
        type="button"
        class="tbtn"
        class:active={toolMode === 'select'}
        onclick={() => onToolModeChange('select')}
      >
        선택 도구
      </button>
      <button
        type="button"
        class="tbtn"
        class:active={toolMode === 'razor'}
        onclick={() => onToolModeChange('razor')}
      >
        면도날 도구
      </button>
      <button type="button" class="tbtn" class:active={snapEnabled} onclick={onToggleSnap}>
        스냅 {snapEnabled ? 'ON' : 'OFF'}
      </button>
      <span class="lod-pill">Zoom {pxPerSec.toFixed(0)}px/s · LOD {currentLod}</span>
    </div>

    <div class="tool-group">
      <button
        type="button"
        class="tbtn"
        onclick={() => {
          const next = computeZoomAnchorScroll({
            oldPxPerSec: pxPerSec,
            newPxPerSec: pxPerSec * 0.8,
            oldScrollPx: scrollPx,
            anchorFrame: playheadFrame,
            fps,
            viewportWidthPx,
            maxDurationFrames: totalFrames,
          });
          onZoomScrollChange(next.pxPerSec, next.scrollPx);
        }}
      >
        줌 -
      </button>
      <button
        type="button"
        class="tbtn"
        onclick={() => {
          const next = computeZoomAnchorScroll({
            oldPxPerSec: pxPerSec,
            newPxPerSec: pxPerSec * 1.25,
            oldScrollPx: scrollPx,
            anchorFrame: playheadFrame,
            fps,
            viewportWidthPx,
            maxDurationFrames: totalFrames,
          });
          onZoomScrollChange(next.pxPerSec, next.scrollPx);
        }}
      >
        줌 +
      </button>
    </div>
  </div>

  {#if magneticPreview}
    <div class="mag-confirm" data-testid="magnetic-confirm-bar">
      <span>
        트랙 <code>{magneticPreview.trackId}</code> magnetic_mode →
        <strong>{magneticPreview.nextEnabled ? 'ON' : 'OFF'}</strong> 확인
        (잠금 영향 {magneticPreview.plan.lock_impacts.length}건 · 리플 이동 {magneticPreview.plan.ripple_shifts.length}건)
      </span>
      <div class="tool-group">
        <button type="button" class="tbtn active" onclick={confirmMagneticToggle}>전환 확정</button>
        <button type="button" class="tbtn" onclick={() => (magneticPreview = null)}>취소</button>
      </div>
    </div>
  {/if}

  <div
    bind:this={focusRef}
    bind:clientWidth={viewportWidthPx}
    tabindex="0"
    class="tl-viewport"
    data-testid="timeline-focus-target"
    onwheel={handleWheel}
  >
    <!-- Marker & Time Ruler -->
    <div class="tl-row ruler-row">
      <div class="track-header ruler-head">
        <strong>마커 · 눈금자</strong>
        <span class="sub-info">{project.timeline.markers.beats.length} beats</span>
      </div>
      <div
        class="track-lane ruler-lane"
        role="slider"
        tabindex="-1"
        aria-valuenow={playheadFrame}
        aria-valuemin={0}
        aria-valuemax={totalFrames}
        onpointerdown={(e) => {
          scrubbing = true;
          handleWindowPointerMove(e);
        }}
      >
        {#each rulerTicks() as f (f)}
          <div class="tick" style="left: {frameToX(f, pxPerSec, fps, scrollPx)}px">
            <span>{formatTimecode(f, fps)}</span>
          </div>
        {/each}

        <!-- Song sections -->
        {#each project.timeline.markers.song_sections as sec (sec.section_id)}
          {@const x = frameToX(sec.tl_range.start.num, pxPerSec, fps, scrollPx)}
          {@const w = Math.max(24, ((sec.tl_range.end.num - sec.tl_range.start.num) / fpsVal) * pxPerSec)}
          <div class="section-band" style="left:{x}px;width:{w}px" title={sec.label}>
            {sec.label}
          </div>
        {/each}

        <!-- Dialogue pauses (Shorts) -->
        {#each project.timeline.markers.dialogue_pauses as pause (pause.pause_id)}
          {@const x = frameToX(pause.tl_range.start.num, pxPerSec, fps, scrollPx)}
          {@const w = Math.max(8, ((pause.tl_range.end.num - pause.tl_range.start.num) / fpsVal) * pxPerSec)}
          <div class="pause-band" style="left:{x}px;width:{w}px" title="Dialogue Pause"></div>
        {/each}

        <!-- Beats -->
        {#each project.timeline.markers.beats as beat (beat.beat_id)}
          <button
            type="button"
            class="marker-pin beat"
            class:verified={beat.human_verified}
            style="left: {frameToX(beat.time.num, pxPerSec, fps, scrollPx)}px"
            title={`${beat.beat_id} (${beat.kind}) @ ${beat.time.num}f`}
            onclick={(e) => {
              e.stopPropagation();
              onSelectBeat(beat.beat_id);
              onSeek(beat.time.num);
            }}
          >
            {beat.cut_intent ? '◆' : '◇'}
          </button>
        {/each}

        <!-- Vocal sync anchors -->
        {#each project.timeline.markers.vocal_sync_anchors as anchor (anchor.anchor_id)}
          <button
            type="button"
            class="marker-pin anchor"
            class:human={anchor.verified_by === 'human'}
            style="left: {frameToX(anchor.song_time.num, pxPerSec, fps, scrollPx)}px"
            title={`Vocal Anchor ${anchor.anchor_id} (${anchor.verified_by})`}
            onclick={(e) => {
              e.stopPropagation();
              onSeek(anchor.song_time.num);
            }}
          >
            ●
          </button>
        {/each}

        <!-- Reversal points (Shorts) -->
        {#each project.timeline.markers.reversal_points as rev (rev.point_id)}
          <button
            type="button"
            class="marker-pin reversal"
            style="left: {frameToX(rev.first_frame_time.num, pxPerSec, fps, scrollPx)}px"
            title={`반전점 ${rev.point_id} @ ${rev.first_frame_time.num}f`}
            onclick={(e) => {
              e.stopPropagation();
              onSeek(rev.first_frame_time.num);
            }}
          >
            ⚑
          </button>
        {/each}
      </div>
    </div>

    <!-- Track Rows -->
    {#each sortedTracks as track (track.track_id)}
      <div
        class="tl-row"
        class:active-track={selectedTrackId === track.track_id}
        ondragover={(e) => e.preventDefault()}
        ondrop={(e) => handleTrackDrop(e, track)}
        role="region"
        aria-label={track.track_id}
      >
        <div
          class="track-header"
          role="button"
          tabindex="-1"
          onclick={() => onSelectTrack(track.track_id)}
          onkeydown={() => {}}
        >
          <div class="th-top">
            <strong>{track.track_id}</strong>
            <span class="th-kind">{track.kind}</span>
          </div>
          <div class="th-badges">
            {#if isGuideTrack(track)}
              <span class="badge blocked" title="가이드 트랙 출력 차단">가이드 출력차단</span>
            {:else}
              <button
                type="button"
                class="mini-btn"
                class:warn={!track.export_enabled}
                onclick={(e) => {
                  e.stopPropagation();
                  onCommand({
                    SetTrackExportEnabled: {
                      track_id: track.track_id,
                      enabled: !track.export_enabled,
                    },
                  });
                }}
              >
                {track.export_enabled ? 'Export ON' : 'Export OFF'}
              </button>
            {/if}
            <button
              type="button"
              class="mini-btn"
              class:on={track.magnetic_mode}
              onclick={(e) => {
                e.stopPropagation();
                requestMagneticToggle(track);
              }}
            >
              {track.magnetic_mode ? 'Mag ON' : 'Mag OFF'}
            </button>
          </div>
        </div>

        <div class="track-lane">
          {#if track.kind === 'subtitle'}
            {#each project.timeline.subtitles as sub (sub.subtitle_id)}
              {@const sx = frameToX(sub.tl_range.start.num, pxPerSec, fps, scrollPx)}
              {@const sw = Math.max(16, ((sub.tl_range.end.num - sub.tl_range.start.num) / fpsVal) * pxPerSec)}
              <button
                type="button"
                class="clip-box subtitle-box"
                style="left:{sx}px;width:{sw}px"
                onclick={() => onSelectSubtitle(sub.subtitle_id)}
              >
                {sub.text}
              </button>
            {/each}
          {:else}
            {#each visibleClipsForTrack(track.track_id) as clip (clip.clip_id)}
              {@const cx = frameToX(clip.tl_range.start.num, pxPerSec, fps, scrollPx)}
              {@const cw = Math.max(8, ((clip.tl_range.end.num - clip.tl_range.start.num) / fpsVal) * pxPerSec)}
              {@const lock = clipLockStrength(clip)}
              {@const rightAdj = adjacentRightClip(clip)}
              {@const peaks = waveformPeaks[`${clip.clip_id}:${currentLod}`]}
              <div
                class="clip-box"
                class:selected={selectedClipIds.includes(clip.clip_id)}
                class:hard-lock={lock === 'HARD_LOCK'}
                class:ai-guard={lock === 'AI_GUARD'}
                style="left:{cx}px;width:{cw}px"
                role="button"
                tabindex="-1"
                data-clip-id={clip.clip_id}
                onclick={(e) => handleClipClick(e, clip)}
                onkeydown={() => {}}
              >
                <!-- Left Trim Handle -->
                <div
                  class="edge-handle left"
                  onpointerdown={(e) => startEdgeDrag(e, clip, 'Start')}
                ></div>

                <div class="clip-label">
                  <span class="clip-name">{clip.clip_id}</span>
                  {#if lock === 'HARD_LOCK'}
                    <span class="lock-tag hard">🔒 HARD</span>
                  {:else if lock === 'AI_GUARD'}
                    <span class="lock-tag ai">🛡 AI</span>
                  {/if}
                </div>

                {#if peaks && peaks.length > 0}
                  <div class="wf-strip">
                    {#each peaks.slice(0, 64) as [mn, mx], idx (idx)}
                      {@const hPct = Math.min(100, Math.max(6, Math.round(((mx - mn) / 65536) * 100)))}
                      <span class="wf-bar" style="height:{hPct}%"></span>
                    {/each}
                  </div>
                {/if}

                <!-- Right Trim Handle or Roll Seam -->
                <div
                  class="edge-handle right"
                  onpointerdown={(e) => startEdgeDrag(e, clip, 'End')}
                ></div>
                {#if rightAdj}
                  <div
                    class="roll-handle"
                    title="롤 편집 드래그"
                    onpointerdown={(e) => startRollDrag(e, clip, rightAdj)}
                  ></div>
                {/if}
              </div>
            {/each}
          {/if}
        </div>
      </div>
    {/each}

    <!-- Snap Guide Line & Drag Ghost -->
    {#if dragState}
      <div
        class="snap-line"
        class:snapped={dragState.snapTargetId !== null}
        style="left: {190 + frameToX(dragState.snappedFrame, pxPerSec, fps, scrollPx)}px"
      >
        <span class="ghost-tag">
          {dragState.snappedFrame}f {dragState.snapTargetId ? `(${dragState.snapTargetId})` : ''}
        </span>
      </div>
    {/if}

    <!-- In / Out markers + Playhead Line -->
    {#if inFrame !== null}
      <div
        class="io-line in"
        style="left: {190 + frameToX(inFrame, pxPerSec, fps, scrollPx)}px"
      ></div>
    {/if}
    {#if outFrame !== null}
      <div
        class="io-line out"
        style="left: {190 + frameToX(outFrame, pxPerSec, fps, scrollPx)}px"
      ></div>
    {/if}
    <div
      class="playhead-line"
      style="left: {190 + frameToX(playheadFrame, pxPerSec, fps, scrollPx)}px"
    ></div>
  </div>
</section>

<style>
  .timeline-shell {
    display: flex;
    flex-direction: column;
    background: #0e131c;
    border-top: 1px solid #263042;
    min-height: 0;
  }
  .tl-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 10px;
    border-bottom: 1px solid #202a3b;
    gap: 8px;
  }
  .tool-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .tbtn {
    background: #1c2536;
    color: #cbd5e1;
    border: 1px solid #30405a;
    border-radius: 5px;
    padding: 3px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .tbtn.active {
    background: #1d4ed8;
    border-color: #60a5fa;
    color: #fff;
  }
  .lod-pill {
    font-size: 11px;
    color: #94a3b8;
  }
  .mag-confirm {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 12px;
    background: #3b2408;
    border-bottom: 1px solid #f59e0b;
    font-size: 12px;
    color: #fde68a;
  }
  .tl-viewport {
    position: relative;
    flex: 1;
    min-height: 220px;
    overflow-y: auto;
    overflow-x: hidden;
    outline: none;
  }
  .tl-viewport:focus {
    box-shadow: inset 0 0 0 1px #3b82f6;
  }
  .tl-row {
    display: flex;
    border-bottom: 1px solid #1b2433;
    min-height: 44px;
  }
  .tl-row.active-track {
    background: rgba(37, 99, 235, 0.06);
  }
  .track-header {
    width: 190px;
    flex: 0 0 190px;
    padding: 5px 8px;
    background: #141b27;
    border-right: 1px solid #263145;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    z-index: 5;
  }
  .th-top {
    display: flex;
    justify-content: space-between;
    gap: 4px;
    color: #e2e8f0;
  }
  .th-kind,
  .sub-info {
    font-size: 10px;
    color: #64748b;
  }
  .th-badges {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
  .mini-btn {
    background: #1f293b;
    color: #cbd5e1;
    border: 1px solid #334155;
    border-radius: 4px;
    padding: 1px 5px;
    font-size: 10px;
    cursor: pointer;
  }
  .mini-btn.on {
    background: #7c2d12;
    border-color: #f97316;
    color: #ffedd5;
  }
  .mini-btn.warn {
    background: #3f1d22;
    border-color: #ef4444;
  }
  .badge.blocked {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 4px;
    background: #450a0a;
    color: #fca5a5;
  }
  .track-lane {
    position: relative;
    flex: 1;
    overflow: hidden;
  }
  .ruler-row {
    min-height: 46px;
    background: #111723;
  }
  .ruler-lane {
    cursor: ew-resize;
  }
  .tick {
    position: absolute;
    top: 2px;
    border-left: 1px solid #334155;
    padding-left: 3px;
    font-size: 9px;
    color: #94a3b8;
    font-family: ui-monospace, Menlo, monospace;
    pointer-events: none;
  }
  .section-band {
    position: absolute;
    bottom: 2px;
    height: 14px;
    background: rgba(56, 189, 248, 0.22);
    border: 1px solid rgba(56, 189, 248, 0.55);
    font-size: 9px;
    color: #bae6fd;
    padding: 0 4px;
    overflow: hidden;
  }
  .pause-band {
    position: absolute;
    top: 16px;
    height: 12px;
    background: rgba(148, 163, 184, 0.28);
  }
  .marker-pin {
    position: absolute;
    top: 16px;
    transform: translateX(-50%);
    background: transparent;
    border: none;
    cursor: pointer;
    font-size: 12px;
    padding: 0;
  }
  .marker-pin.beat {
    color: #fde047;
  }
  .marker-pin.beat.verified {
    color: #38bdf8;
  }
  .marker-pin.anchor {
    color: #fb923c;
  }
  .marker-pin.anchor.human {
    color: #4ade80;
  }
  .marker-pin.reversal {
    color: #f87171;
  }
  .clip-box {
    position: absolute;
    top: 4px;
    bottom: 4px;
    background: #1e3a5f;
    border: 1px solid #3b82f6;
    border-radius: 5px;
    color: #e2e8f0;
    font-size: 10px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    padding: 2px 6px;
    box-sizing: border-box;
    overflow: hidden;
    user-select: none;
  }
  .clip-box.selected {
    box-shadow: 0 0 0 2px #facc15;
  }
  .clip-box.hard-lock {
    background: #3b1721;
    border: 1px solid #ef4444;
    background-image: repeating-linear-gradient(
      -45deg,
      rgba(239, 68, 68, 0.14),
      rgba(239, 68, 68, 0.14) 6px,
      transparent 6px,
      transparent 12px
    );
  }
  .clip-box.ai-guard {
    border-color: #38bdf8;
  }
  .subtitle-box {
    background: #2e2645;
    border-color: #a78bfa;
    justify-content: center;
    cursor: pointer;
  }
  .clip-label {
    display: flex;
    justify-content: space-between;
    gap: 4px;
    align-items: center;
  }
  .clip-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lock-tag {
    font-size: 9px;
    padding: 0 3px;
    border-radius: 3px;
    flex-shrink: 0;
  }
  .lock-tag.hard {
    background: #7f1d1d;
    color: #fecaca;
  }
  .lock-tag.ai {
    background: #0c4a6e;
    color: #bae6fd;
  }
  .wf-strip {
    height: 16px;
    display: flex;
    align-items: flex-end;
    gap: 1px;
    opacity: 0.78;
  }
  .wf-bar {
    flex: 1;
    background: #60a5fa;
    min-width: 1px;
  }
  .edge-handle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
  }
  .edge-handle.left {
    left: 0;
  }
  .edge-handle.right {
    right: 0;
  }
  .roll-handle {
    position: absolute;
    top: 0;
    bottom: 0;
    right: -4px;
    width: 8px;
    cursor: ew-resize;
    z-index: 4;
  }
  .playhead-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: #f43f5e;
    pointer-events: none;
    z-index: 8;
  }
  .io-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    border-left: 1px dashed #22c55e;
    pointer-events: none;
    z-index: 6;
  }
  .snap-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: #facc15;
    pointer-events: none;
    z-index: 9;
  }
  .ghost-tag {
    position: absolute;
    top: 4px;
    left: 4px;
    background: #713f12;
    color: #fef08a;
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 4px;
    white-space: nowrap;
  }
</style>
