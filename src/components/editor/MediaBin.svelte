<script lang="ts">
  import {
    assetDurationFrames,
    normalizeSourceRangeToAssetGrid,
  } from '../../lib/editor/sourceEditIntents';
  import { makeTimeRange } from '../../lib/editor/timelineMath';
  import type { AssetPreviewInfo, JsonFps, JsonMediaAsset, JsonProject } from '../../lib/editor/types';
  import { reconcileAssetStatus } from '../../lib/editor/audioAlign';
  import { isGuideAudioRole } from '../../lib/editor/externalDrop';
  import { fetchAssetPreviewInfo } from '../../lib/editor/api';
  import { buildAssetDisplayNames, buildClipDisplayNames } from '../../lib/editor/mediaPreview';
  import EditorIcon from './EditorIcon.svelte';
  import TitlePlateLibrary from './TitlePlateLibrary.svelte';
  import type { Language } from '../../lib/i18n';
  import { titlePlateStore } from '../../lib/editor/titlePlateStore.svelte';
  import { deriveProxyAssetDisplay } from '../../modules/proxy-status-icon-ui.mjs';
  import {
    TEXT_CLIP_PRESETS,
    buildAddTextClipCommand,
    defaultTextClipEndFrame,
    makeTextClipId,
  } from '../../modules/monta-media-tabs-text.mjs';

  // Mirrors src/modules/empty-project-import-cta/formats.mjs for the empty dropzone UI.
  const SUPPORTED_FORMAT_HINT = 'MP4·MOV·MKV·WebM·AVI / WAV·MP3·M4A';
  const ACCEPT_ATTRIBUTE = '.mp4,.mov,.mkv,.webm,.avi,.wav,.mp3,.m4a';
  import {
    assetPreviewKey,
    buildAssetThumbnailUrl,
    buildMediaCardSummary,
    canHoverPreview,
    fallbackAssetDurationLabel,
    pauseOtherMediaPreviews,
  } from '../../lib/editor/mediaPreview';

  interface Props {
    project: JsonProject;
    language?: Language;
    activeTab?: 'media' | 'text';
    onTitlePlateActivate?: () => void;
    playheadFrame: number;
    selectedTrackId: string | null;
    selectedClipIds: string[];
    /** Shared with the shell top picker and the keyboard replace path (single source of truth). */
    sourceAssetId: string;
    /** Explicit source In/Out frames; null = whole asset. */
    sourceRangeFrames: { start: number; end: number } | null;
    onSourceSelect: (assetId: string) => void;
    onSourceRangeChange: (range: { start: number; end: number } | null) => void;
    onCommand: (cmd: unknown) => unknown | Promise<unknown>;
    onSelectSubtitle?: (subtitleId: string) => void;
    onRelink: (assetId: string, candidatePath: string, dryRun: boolean, acceptHashMismatch?: boolean) => void;
    onSoundAlign?: (clipIds: string[]) => void;
    onImportPaths?: (paths: string[]) => void;
    onImportDialog?: () => void;
    /** Timeline transport state: hover previews stay paused while timeline plays. */
    isPlaying?: boolean;
    /** Called when a user starts source-monitor playback so timeline audio can stop. */
    onPreviewPlaybackStart?: () => void;
    /** Optional per-asset automatic proxy state for status badges. */
    proxyStatuses?: Record<string, { status: string; progress: number }>;
  }

  let {
    project,
    language = 'ko',
    activeTab = $bindable<'media' | 'text'>('media'),
    onTitlePlateActivate,
    playheadFrame,
    selectedTrackId,
    selectedClipIds,
    sourceAssetId,
    sourceRangeFrames,
    onSourceSelect,
    onSourceRangeChange,
    onCommand,
    onSelectSubtitle,
    onRelink,
    onSoundAlign,
    onImportPaths,
    onImportDialog,
    isPlaying = false,
    onPreviewPlaybackStart,
    proxyStatuses = {},
  }: Props = $props();

  function proxyDisplay(assetId: string) {
    return deriveProxyAssetDisplay(proxyStatuses[assetId]);
  }

  let importInputEl = $state<HTMLInputElement | null>(null);

  function triggerImportPicker() {
    if (onImportDialog) {
      onImportDialog();
      return;
    }
    importInputEl?.click();
  }

  function handleImportPicked(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0) return;
    const paths = files.map((file) => {
      const nativePath = (file as File & { path?: string }).path;
      return nativePath || file.name;
    });
    onImportPaths?.(paths);
  }

  let search = $state('');
  let roleFilter = $state('all');
  let poolFilter = $state('all');
  let relinkCandidatePath = $state('');
  let assetContextMenu = $state<{ x: number; y: number; clipIds: string[] } | null>(null);
  let mediaDragDepth = $state(0);
  let mediaDragOver = $state(false);
  let textAddBusy = $state(false);

  function dragCarriesFiles(ev: DragEvent): boolean {
    try {
      return Array.from(ev.dataTransfer?.types ?? []).includes('Files');
    } catch {
      return false;
    }
  }
  function resetMediaDrag() {
    mediaDragDepth = 0;
    mediaDragOver = false;
  }
  function handleMediaDragEnter(ev: DragEvent) {
    if (!dragCarriesFiles(ev)) return;
    ev.preventDefault();
    mediaDragDepth += 1;
    mediaDragOver = true;
  }
  function handleMediaDragOver(ev: DragEvent) {
    if (!dragCarriesFiles(ev)) return;
    ev.preventDefault();
    mediaDragOver = true;
  }
  function handleMediaDragLeave() {
    if (mediaDragDepth === 0 && !mediaDragOver) return;
    mediaDragDepth = Math.max(0, mediaDragDepth - 1);
    if (mediaDragDepth === 0) mediaDragOver = false;
  }

  const fps: JsonFps = $derived(project.timeline.sequence.fps);

  const selectedAsset = $derived(
    project.assets.find((a) => a.asset_id === sourceAssetId) ?? project.assets[0] ?? null
  );
  const assetDisplayNames = $derived(buildAssetDisplayNames(project.assets));
  const clipDisplayNames = $derived(
    buildClipDisplayNames(project.timeline.clips, project.assets)
  );
  const assetDisplayLabel = (asset: { asset_id: string }) =>
    assetDisplayNames.get(asset.asset_id) ?? '미디어';
  const selectedProxyDisplay = $derived(
    selectedAsset?.media_kind === 'video' ? proxyDisplay(selectedAsset.asset_id) : null
  );

  const assetFrames = $derived(
    selectedAsset
      ? (assetDurationFrames(selectedAsset, fps) ?? Math.max(1, selectedAsset.duration.num))
      : 0
  );
  const sourceInFrame = $derived(sourceRangeFrames?.start ?? 0);
  const sourceOutFrame = $derived(sourceRangeFrames?.end ?? assetFrames);
  const targetClip = $derived(
    project.timeline.clips.find((c) => c.clip_id === selectedClipIds[0]) ?? null
  );
  const targetFrames = $derived(
    targetClip ? targetClip.tl_range.end.num - targetClip.tl_range.start.num : 0
  );
  const targetHardLocked = $derived(
    targetClip
      ? project.lock_table.some(
          (l) => l.strength === 'HARD_LOCK' && l.scope.clip_ids.includes(targetClip.clip_id)
        )
      : false
  );

  let previewInfo = $state<Record<string, AssetPreviewInfo>>({});
  let previewErrors = $state<Record<string, string>>({});
  let hoveredAssetId = $state<string | null>(null);
  const previewRequested = new Set<string>();

  const selectedPreviewInfo = $derived(
    selectedAsset ? previewInfo[assetPreviewKey(selectedAsset)] : undefined
  );

  async function loadPreviewInfos(assets: JsonMediaAsset[]) {
    const pending = assets.filter((a) => {
      const key = assetPreviewKey(a);
      return !previewInfo[key] && !previewErrors[key] && !previewRequested.has(key);
    });
    if (pending.length === 0) return;
    for (const asset of pending) previewRequested.add(assetPreviewKey(asset));
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const asset = pending[cursor++];
        const key = assetPreviewKey(asset);
        try {
          const info = await fetchAssetPreviewInfo(asset.asset_id);
          previewInfo = { ...previewInfo, [key]: info };
        } catch (err) {
          previewRequested.delete(key);
          previewErrors = {
            ...previewErrors,
            [key]: err instanceof Error ? err.message : '미리보기 정보 오류',
          };
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(4, pending.length) }, () => worker())
    );
  }

  $effect(() => {
    const assets = project.assets;
    void loadPreviewInfos(assets);
  });

  function autoplayHoverVideo(node: HTMLVideoElement) {
    const tryPlay = () => {
      if (!node.paused) return;
      node.muted = true;
      void node.play().catch(() => {});
    };
    node.addEventListener('loadeddata', tryPlay);
    node.addEventListener('canplay', tryPlay);
    tryPlay();
    return {
      destroy() {
        node.removeEventListener('loadeddata', tryPlay);
        node.removeEventListener('canplay', tryPlay);
        node.pause();
      },
    };
  }

  function handleAssetEnter(asset: JsonMediaAsset) {
    hoveredAssetId = asset.asset_id;
  }

  function handleAssetLeave(asset: JsonMediaAsset) {
    if (hoveredAssetId === asset.asset_id) hoveredAssetId = null;
  }

  const roles = $derived(
    Array.from(new Set(project.assets.map((a) => a.role))).sort()
  );

  const filteredAssets = $derived(
    project.assets.filter((a) => {
      if (roleFilter !== 'all' && a.role !== roleFilter) return false;
      if (poolFilter !== 'all' && a.pool_status !== poolFilter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          a.asset_id.toLowerCase().includes(q) ||
          a.rel_path.toLowerCase().includes(q) ||
          a.role.toLowerCase().includes(q)
        );
      }
      return true;
    })
  );

  function previewPositionStyle(position: string): string {
    if (position.startsWith('top')) return 'align-items:flex-start;';
    if (position.startsWith('middle')) return 'align-items:center;';
    return 'align-items:flex-end;';
  }

  function previewJustify(position: string): string {
    if (position.endsWith('left')) return 'justify-content:flex-start;';
    if (position.endsWith('right')) return 'justify-content:flex-end;';
    return 'justify-content:center;';
  }

  function presetPreviewStyle(style: {
    font_family: string;
    font_size_px: number;
    color: string;
    background_color: string;
    background_alpha: number;
    outline_color: string;
    outline_width_px: number;
  }): string {
    const alpha = Math.max(0, Math.min(255, style.background_alpha)) / 255;
    const size = Math.max(12, Math.min(30, Math.round(style.font_size_px / 3.2)));
    const outline = Math.max(0, Math.min(4, style.outline_width_px / 2));
    return [
      `font-family:'${style.font_family}',sans-serif`,
      `font-size:${size}px`,
      `color:${style.color}`,
      `background:${style.background_color}`,
      `background:rgba(${parseInt(style.background_color.slice(1, 3), 16)},${parseInt(style.background_color.slice(3, 5), 16)},${parseInt(style.background_color.slice(5, 7), 16)},${alpha})`,
      `text-shadow:0 0 ${outline}px ${style.outline_color}, 0 1px ${outline}px ${style.outline_color}`,
    ].join(';');
  }

  async function addTextClipPreset(preset: (typeof TEXT_CLIP_PRESETS)[number]) {
    if (textAddBusy) return;
    textAddBusy = true;
    try {
      let trackId = project.timeline.tracks.find((t) => t.kind === 'subtitle')?.track_id;
      if (!trackId) {
        trackId = 'trk_sub';
        const maxOrder = project.timeline.tracks.reduce((max, t) => Math.max(max, t.order), 0);
        await onCommand({
          AddTrack: {
            track: {
              track_id: trackId,
              kind: 'subtitle',
              order: maxOrder + 1,
              magnetic_mode: false,
              muted: false,
              solo: false,
              export_enabled: true,
            },
          },
        });
      }
      const targetFrames = project.timeline.sequence.target_duration.num;
      const startFrame = Math.max(0, Math.min(Math.max(0, targetFrames - 1), playheadFrame));
      const endFrame = defaultTextClipEndFrame(startFrame, fps, targetFrames);
      const subtitleId = makeTextClipId();
      await onCommand(
        buildAddTextClipCommand({
          presetId: preset.id,
          startFrame,
          endFrame,
          fps,
          trackId,
          subtitleId,
          targetDurationFrames: targetFrames,
        })
      );
      onSelectSubtitle?.(subtitleId);
    } finally {
      textAddBusy = false;
    }
  }

  function selectAsset(asset: JsonMediaAsset) {
    // Selecting a source never promotes it; promotion stays the explicit button below.
    onSourceSelect(asset.asset_id);
    relinkCandidatePath = asset.rel_path;
  }

  function commitSourceRange(which: 'in' | 'out', raw: string) {
    const value = Number.parseInt(raw, 10);
    if (!Number.isFinite(value)) return;
    onSourceRangeChange({
      start: which === 'in' ? value : sourceInFrame,
      end: which === 'out' ? value : sourceOutFrame,
    });
  }

  function targetTrack(): string {
    if (selectedTrackId && selectedAsset) {
      const tr = project.timeline.tracks.find((t) => t.track_id === selectedTrackId);
      if (
        tr &&
        ((selectedAsset.media_kind === 'video' && tr.kind.startsWith('video')) ||
          (selectedAsset.media_kind === 'audio' && tr.kind.startsWith('audio')))
      ) {
        return tr.track_id;
      }
    }
    if (selectedAsset?.media_kind === 'audio') {
      if (isGuideAudioRole(selectedAsset.role)) {
        const exactKind =
          selectedAsset.role === 'mr_guide' ? 'audio_mr_guide' : 'audio_vocal_guide';
        const guideTr =
          project.timeline.tracks.find((t) => t.kind === exactKind) ??
          project.timeline.tracks.find(
            (t) => t.kind.startsWith('audio') && t.kind.includes('guide'),
          );
        if (guideTr) return guideTr.track_id;
      }
      const audioTr =
        project.timeline.tracks.find(
          (t) => t.kind.startsWith('audio') && !t.kind.includes('guide'),
        ) ?? project.timeline.tracks.find((t) => t.kind.startsWith('audio'));
      return audioTr?.track_id ?? 'trk_a1';
    }
    const videoTr = project.timeline.tracks.find((t) => t.kind.startsWith('video'));
    return videoTr?.track_id ?? 'trk_v1';
  }

  function nextClipId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 999)}`;
  }

  /** 시퀀스 끝을 넘는 삽입은 엔진이 거부하므로 남은 길이에 맞춰 자른다. */
  function clampRangeToSequence(range: { start: number; end: number }): { start: number; end: number } {
    const maxEnd = project.timeline.sequence.target_duration.num;
    const remaining = Math.max(1, maxEnd - playheadFrame);
    if (range.end - range.start <= remaining) return range;
    return { start: range.start, end: range.start + remaining };
  }

  function triggerInsert() {
    if (!selectedAsset) return;
    const rawRange = normalizeSourceRangeToAssetGrid(
      sourceInFrame,
      sourceOutFrame,
      selectedAsset,
      fps
    );
    if (!rawRange) return;
    const range = clampRangeToSequence(rawRange);
    onCommand({
      InsertClip: {
        track_id: targetTrack(),
        at_time: { num: playheadFrame, timebase: fps.num, rate_den: fps.den },
        asset_id: selectedAsset.asset_id,
        src_range: makeTimeRange(range.start, range.end, fps),
        new_clip_id: nextClipId('clp_ins'),
        role_hint: selectedAsset.role,
        ripple_override: null,
      },
    });
  }

  function triggerOverwrite() {
    if (!selectedAsset) return;
    const rawRange = normalizeSourceRangeToAssetGrid(
      sourceInFrame,
      sourceOutFrame,
      selectedAsset,
      fps
    );
    if (!rawRange) return;
    const range = clampRangeToSequence(rawRange);
    const dur = range.end - range.start;
    onCommand({
      OverwriteClip: {
        track_id: targetTrack(),
        tl_range: makeTimeRange(playheadFrame, playheadFrame + dur, fps),
        asset_id: selectedAsset.asset_id,
        src_range: makeTimeRange(range.start, range.end, fps),
        new_clip_id: nextClipId('clp_ovw'),
        role_hint: selectedAsset.role,
      },
    });
  }

  function triggerPromote(assetId: string) {
    onCommand({ PromoteAsset: { asset_id: assetId } });
  }

  function openAssetContextMenu(ev: MouseEvent, asset: JsonMediaAsset) {
    ev.preventDefault();
    ev.stopPropagation();
    const ids = project.timeline.clips
      .filter((c) => c.asset_id === asset.asset_id)
      .map((c) => c.clip_id);
    assetContextMenu = {
      x: ev.clientX,
      y: ev.clientY,
      clipIds: ids.length ? ids : [...selectedClipIds],
    };
  }

  function handleDragStart(ev: DragEvent, asset: JsonMediaAsset) {
    selectAsset(asset);
    const sameAsset = selectedAsset?.asset_id === asset.asset_id;
    const start = sameAsset ? sourceInFrame : 0;
    const end = sameAsset
      ? sourceOutFrame
      : Math.max(1, assetDurationFrames(asset, fps) ?? asset.duration.num);
    ev.dataTransfer?.setData(
      'application/montacut-asset',
      JSON.stringify({
        asset_id: asset.asset_id,
        role: asset.role,
        media_kind: asset.media_kind,
        src_start: start,
        src_end: end,
      })
    );
  }
</script>

<svelte:window
  onclick={() => (assetContextMenu = null)}
  ondrop={resetMediaDrag}
  onkeydown={(e) => {
    if (e.key === 'Escape') assetContextMenu = null;
  }}
/>
<aside
  class="panel media-bin"
  data-testid="media-bin"
  class:media-drag-over={mediaDragOver}
  ondragenter={handleMediaDragEnter}
  ondragover={handleMediaDragOver}
  ondragleave={handleMediaDragLeave}
  ondrop={resetMediaDrag}
>
  <header class="panel-header">
    <h3>미디어</h3>
    <div class="panel-head-actions">
      <span class="count-pill">{filteredAssets.length} / {project.assets.length}</span>
      <button
        type="button"
        class="btn import-btn icon-only"
        data-testid="media-import-btn"
        aria-label="미디어 가져오기"
        title="미디어 가져오기 (Cmd+O · 파일을 여기로 끌어다 놓아도 됩니다)"
        onclick={triggerImportPicker}
      >
        <EditorIcon name="import" size={15} />
      </button>
      <input
        bind:this={importInputEl}
        type="file"
        multiple
        accept="video/*,audio/*,.mp4,.mov,.mkv,.webm,.wav,.mp3,.m4a"
        class="import-input"
        data-testid="media-import-input"
        onchange={handleImportPicked}
      />
    </div>
  </header>

  <div class="bin-tabs" role="tablist" aria-label="미디어 영역 탭" data-testid="media-bin-tabs">
    <button
      type="button"
      role="tab"
      class="bin-tab"
      class:active={activeTab === 'media'}
      aria-selected={activeTab === 'media'}
      data-testid="media-bin-tab-media"
      onclick={() => (activeTab = 'media')}
    >미디어</button>
    <button
      type="button"
      role="tab"
      class="bin-tab"
      class:active={activeTab === 'text'}
      aria-selected={activeTab === 'text'}
      data-testid="media-bin-tab-text"
      onclick={() => (activeTab = 'text')}
    >텍스트</button>
  </div>

  {#if activeTab === 'media'}
  <div class="filters">
    <input
      type="search"
      bind:value={search}
      placeholder="파일명 / 경로 검색..."
      class="input"
    />
    <div class="filter-row">
      <select bind:value={roleFilter} class="select">
        <option value="all">모든 역할</option>
        {#each roles as r}
          <option value={r}>{r}</option>
        {/each}
      </select>
      <select bind:value={poolFilter} class="select">
        <option value="all">모든 상태</option>
        <option value="active_valid">사용 가능</option>
        <option value="reserve_unselected">예비</option>
        <option value="unusable_quarantined">격리됨</option>
        <option value="reference_isolated">참조 전용</option>
      </select>
    </div>
  </div>

  <div class="asset-list">
    {#if project.assets.length === 0}
      <div
        class="empty-dropzone"
        class:drag-over={mediaDragOver}
        role="region"
        aria-label="빈 프로젝트 미디어 드롭존"
        data-testid="empty-import-dropzone"
        data-drop-highlighted={mediaDragOver ? 'true' : 'false'}
        data-accept={ACCEPT_ATTRIBUTE}
        ondragenter={handleMediaDragEnter}
        ondragover={handleMediaDragOver}
        ondragleave={handleMediaDragLeave}
        ondrop={resetMediaDrag}
      >
        <span class="empty-drop-icon" aria-hidden="true">⇩</span>
        <strong>영상을 여기로 끌어다 놓으세요</strong>
        <span class="empty-drop-hint">{SUPPORTED_FORMAT_HINT}</span>
        <button
          type="button"
          class="btn primary empty-drop-btn"
          onclick={triggerImportPicker}
        >
          파일 선택
        </button>
      </div>
    {:else}
    {#each filteredAssets as asset (asset.asset_id)}
      {@const pkey = assetPreviewKey(asset)}
      {@const proxy = asset.media_kind === 'video' ? proxyDisplay(asset.asset_id) : null}
      {@const summary = buildMediaCardSummary(
        asset,
        previewInfo[pkey],
        fallbackAssetDurationLabel(asset, fps)
      )}
      <button
        type="button"
        class="asset-card"
        class:selected={selectedAsset?.asset_id === asset.asset_id}
        class:quarantined={asset.pool_status !== 'active_valid'}
        class:offline={asset.status !== 'online'}
        draggable="true"
        data-testid="asset-card"
        data-asset-id={asset.asset_id}
        ondragstart={(e) => handleDragStart(e, asset)}
        onclick={() => selectAsset(asset)}
        oncontextmenu={(e) => openAssetContextMenu(e, asset)}
        onpointerenter={() => handleAssetEnter(asset)}
        onpointerleave={() => handleAssetLeave(asset)}
      >
        <div class="asset-card-row">
          <div class="asset-thumb">
            {#if hoveredAssetId === asset.asset_id && canHoverPreview(asset, previewInfo[pkey], isPlaying)}
              <video
                class="thumb-media"
                data-media-preview
                src={previewInfo[pkey]?.preview_url ?? ''}
                muted
                autoplay
                loop
                playsinline
                preload="metadata"
                use:autoplayHoverVideo
                onplay={(e) => pauseOtherMediaPreviews(e.currentTarget)}
              >
                <track kind="captions" />
              </video>
            {:else}
              <img
                class="thumb-media"
                src={previewInfo[pkey]?.thumbnail_url ??
                  buildAssetThumbnailUrl(asset.asset_id, asset.content_sha256.slice(0, 12))}
                alt=""
                decoding="async"
              />
            {/if}
            <span class="thumb-dur">{summary.duration}</span>
            {#if asset.media_kind === 'video'}
              <span class="thumb-play" aria-hidden="true">▶</span>
            {:else if asset.media_kind === 'audio'}
              <span class="thumb-play" aria-hidden="true">♪</span>
            {/if}
          </div>
          <div class="asset-body" data-testid="media-card-summary">
            <div class="asset-top">
              <span
                class="asset-id"
                title={[summary.detailTitle, asset.role].filter(Boolean).join(' · ') || assetDisplayLabel(asset)}
              >{assetDisplayLabel(asset)}</span>
              {#if proxy}
                <span
                  class="proxy-icon {proxy.state}"
                  data-testid="asset-proxy-status"
                  data-proxy-state={proxy.state}
                  title={proxy.tooltip}
                  aria-label={proxy.ariaLabel}
                  role="img"
                >
                  <EditorIcon name={proxy.icon} size={14} />
                  {#if proxy.showProgress && proxy.progressPercent !== null}
                    <span class="proxy-icon-progress">{proxy.progressPercent}%</span>
                  {/if}
                </span>
              {/if}
            </div>
            {#if asset.status !== 'online' || asset.pool_status !== 'active_valid'}
              <div class="asset-meta">
                {#if asset.status !== 'online'}
                  <span class="status-pill warn">
                    {reconcileAssetStatus(asset.status, []).label}
                  </span>
                {/if}
                {#if asset.pool_status !== 'active_valid'}
                  <span class="pool-pill isolated">{asset.pool_status}</span>
                {/if}
              </div>
            {/if}
          </div>
        </div>
      </button>
    {/each}
    {/if}
  </div>

  {#if assetContextMenu}
    <div
      class="asset-context-menu"
      role="menu"
      data-testid="media-bin-context-menu"
      style="left:{assetContextMenu.x}px;top:{assetContextMenu.y}px"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        data-testid="media-bin-sound-align-menu-item"
        disabled={assetContextMenu.clipIds.length === 0}
        title="사운드 위치 정렬"
        onclick={() => {
          const ids = assetContextMenu?.clipIds ?? [];
          assetContextMenu = null;
          onSoundAlign?.(ids);
        }}
      >
        <EditorIcon name="sound-align" size={14} />
        <span>사운드 위치 정렬</span>
      </button>
    </div>
  {/if}

  {#if selectedAsset}
    <section class="source-inspector">
      <div class="source-preview" data-testid="source-monitor">
        <div class="source-preview-head">
          <strong>소스 미리보기</strong>
        </div>
        {#if selectedPreviewInfo}
          <div class="source-stage">
            {#if selectedAsset.media_kind === 'video'}
              <video
                class="source-media"
                data-media-preview
                src={selectedPreviewInfo.preview_url}
                controls
                preload="metadata"
                playsinline
                onplay={(e) => {
                  hoveredAssetId = null;
                  pauseOtherMediaPreviews(e.currentTarget);
                  onPreviewPlaybackStart?.();
                }}
              >
                <track kind="captions" />
              </video>
            {:else if selectedAsset.media_kind === 'audio'}
              <img
                class="source-wave"
                src={selectedPreviewInfo.thumbnail_url}
                alt="오디오 파형"
              />
              <audio
                class="source-audio"
                data-media-preview
                src={selectedPreviewInfo.preview_url}
                controls
                preload="metadata"
                onplay={(e) => {
                  hoveredAssetId = null;
                  pauseOtherMediaPreviews(e.currentTarget);
                  onPreviewPlaybackStart?.();
                }}
              ></audio>
            {:else if selectedAsset.media_kind === 'image'}
              <img
                class="source-media source-image"
                src={selectedPreviewInfo.preview_url}
                alt={assetDisplayLabel(selectedAsset)}
              />
            {:else}
              <div class="preview-loading">자막 미리보기 없음</div>
            {/if}
          </div>
          {@const selectedSummary = buildMediaCardSummary(
            selectedAsset,
            selectedPreviewInfo,
            fallbackAssetDurationLabel(selectedAsset, fps)
          )}
          <div
            class="preview-meta"
            data-testid="source-preview-meta"
            title={selectedSummary.detailTitle || assetDisplayLabel(selectedAsset)}
          >
            <span class="preview-name">{assetDisplayLabel(selectedAsset)}</span>
            <span class="preview-dims">{selectedSummary.duration}</span>
          </div>
        {:else if previewErrors[assetPreviewKey(selectedAsset)]}
          <div class="preview-error" role="status">미리보기 정보를 불러오지 못했습니다</div>
        {:else}
          <div class="preview-loading">미리보기 정보 불러오는 중…</div>
        {/if}
      </div>
      <div class="source-title">
        <strong title={assetDisplayLabel(selectedAsset)}>{assetDisplayLabel(selectedAsset)}</strong>
        {#if selectedProxyDisplay}
          <span
            class="proxy-icon source {selectedProxyDisplay.state}"
            data-testid="source-proxy-status"
            data-proxy-state={selectedProxyDisplay.state}
            title={selectedProxyDisplay.tooltip}
            aria-label={selectedProxyDisplay.ariaLabel}
            role="img"
          >
            <EditorIcon name={selectedProxyDisplay.icon} size={14} />
          </span>
        {/if}
      </div>
      <div class="io-row">
        <label>
          In(f)
          <input
            type="number"
            value={sourceInFrame}
            min="0"
            max={assetFrames}
            aria-label="소스 시작 프레임"
            data-testid="source-in-frame"
            onchange={(e) => commitSourceRange('in', e.currentTarget.value)}
          />
        </label>
        <label>
          Out(f)
          <input
            type="number"
            value={sourceOutFrame}
            min="1"
            max={assetFrames}
            aria-label="소스 끝 프레임"
            data-testid="source-out-frame"
            onchange={(e) => commitSourceRange('out', e.currentTarget.value)}
          />
        </label>
        {#if sourceRangeFrames}
          <button
            type="button"
            class="btn icon-only"
            aria-label="소스 범위 해제"
            title="소스 범위 해제"
            onclick={() => onSourceRangeChange(null)}
          >
            <EditorIcon name="clear" size={14} />
          </button>
        {/if}
      </div>
      <div class="range-hint" data-testid="source-range-hint" role="status">
        {sourceInFrame}–{sourceOutFrame}f ({Math.max(0, sourceOutFrame - sourceInFrame)}f)
        {#if sourceOutFrame - sourceInFrame > Math.max(1, project.timeline.sequence.target_duration.num - playheadFrame)}
          · <strong>시퀀스 끝에 맞춰 잘림</strong>
        {/if}
        {#if targetClip}
          · 대상 {clipDisplayNames.get(targetClip.clip_id) ?? '클립'} {targetFrames}f
          {#if sourceOutFrame - sourceInFrame < targetFrames}
            · <strong>대상보다 짧아 교체 불가</strong>
          {/if}
          {#if targetHardLocked}
            · <strong>하드 잠금 보호 중</strong>
          {/if}
        {:else}
          · 교체할 클립을 선택하세요
        {/if}
      </div>
      <div class="action-row">
        <button
          type="button"
          class="btn icon-only"
          aria-label="타임라인에 삽입"
          title="타임라인에 삽입"
          onclick={triggerInsert}
        >
          <EditorIcon name="insert" size={14} />
        </button>
        <button
          type="button"
          class="btn icon-only"
          aria-label="타임라인에 덮어쓰기"
          title="타임라인에 덮어쓰기"
          onclick={triggerOverwrite}
        >
          <EditorIcon name="overwrite" size={14} />
        </button>
      </div>

      {#if selectedAsset.pool_status !== 'active_valid'}
        <div class="guard-box">
          <span>풀 상태: {selectedAsset.pool_status} ({selectedAsset.quarantine_reason ?? '제한'})</span>
          <button
            type="button"
            class="btn warn icon-only"
            aria-label="자산 승격"
            title="자산 승격"
            onclick={() => triggerPromote(selectedAsset.asset_id)}
          >
            <EditorIcon name="promote" size={14} />
          </button>
        </div>
      {/if}

      {#if selectedAsset.status !== 'online'}
        <div class="relink-box">
          <div class="relink-warn">상태 경고: {selectedAsset.status}</div>
          <input
            type="text"
            class="input"
            bind:value={relinkCandidatePath}
            placeholder="media_root 기준 상대 경로"
          />
          <div class="action-row">
            <button
              type="button"
              class="btn icon-text"
              title="Dry-Run 재연결 검사"
              onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, true)}
            >
              <EditorIcon name="review" size={14} /> Dry-Run 검사
            </button>
            <button
              type="button"
              class="btn primary icon-text"
              title="원본 재연결"
              onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, false)}
            >
              <EditorIcon name="reference" size={14} /> 원본 재연결
            </button>
          </div>
          {#if selectedAsset.status === 'hash_mismatch'}
            <div class="action-row">
              <button
                type="button"
                class="btn warn icon-text"
                title="해시·타임베이스 갱신 검사"
                onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, true, true)}
              >
                <EditorIcon name="review" size={14} /> 해시·타임베이스 갱신 검사
              </button>
              <button
                type="button"
                class="btn warn icon-text"
                title="해시·타임베이스 갱신 후 재연결"
                onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, false, true)}
              >
                <EditorIcon name="reference" size={14} /> 해시·타임베이스 갱신 후 재연결
              </button>
            </div>
          {/if}
        </div>
      {/if}
    </section>
  {/if}
  {:else}
    <div class="text-clip-panel" role="tabpanel" data-testid="media-bin-text-panel">
      <TitlePlateLibrary {language} onActivate={onTitlePlateActivate} />
      <div class="text-panel-divider" aria-hidden="true"></div>
      <div class="text-panel-hint">
        프리셋을 누르면 현재 재생헤드({playheadFrame}f)에 텍스트 클립이 추가됩니다. 추가 후 인스펙터에서 내용·폰트·크기·색상·위치를 수정하세요.
      </div>
      <div class="text-preset-list">
        {#each TEXT_CLIP_PRESETS as preset (preset.id)}
          <button
            type="button"
            class="text-preset-card"
            data-testid={`text-clip-preset-${preset.id}`}
            data-preset-id={preset.id}
            title={`${preset.label} · ${preset.description}`}
            disabled={textAddBusy}
            onclick={() => void addTextClipPreset(preset)}
          >
            <div
              class="text-preset-preview"
              style={`${previewPositionStyle(preset.style.position)}${previewJustify(preset.style.position)}`}
            >
              <span class="text-preset-sample" style={presetPreviewStyle(preset.style)}>
                {preset.sampleText}
              </span>
            </div>
            <div class="text-preset-meta">
              <strong>{preset.label}</strong>
              <span>{preset.description}</span>
            </div>
          </button>
        {/each}
      </div>
    </div>
  {/if}
</aside>

<style>
  .media-bin {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    background: #141923;
    border-right: 1px solid #263042;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
  }
  .media-bin.media-drag-over {
    box-shadow: inset 0 0 0 1px var(--mc-tungsten-amber, #f2a33c);
  }
  .panel-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .panel-header h3 {
    margin: 0;
    font-size: 13px;
    color: #e2e8f0;
  }
  .panel-head-actions {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .import-btn {
    padding: 3px 7px;
    font-size: 10px;
  }
  .import-input {
    display: none;
  }
  .count-pill {
    font-size: 11px;
    color: #94a3b8;
  }
  .filters {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .filter-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .input,
  .select {
    background: #0d1118;
    color: #e2e8f0;
    border: 1px solid #2e3b52;
    border-radius: 5px;
    padding: 5px 7px;
    font-size: 12px;
  }
  .asset-list {
    flex: 1 1 130px;
    min-height: 96px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .empty-dropzone {
    flex: 1;
    min-height: 150px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 14px 10px;
    border: 1px dashed #3b4f70;
    border-radius: 8px;
    background: #0f1520;
    color: #cbd5e1;
    text-align: center;
    transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease;
  }
  .empty-dropzone.drag-over {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    background: #13233b;
    box-shadow: 0 0 0 2px rgba(242, 163, 60, 0.25) inset;
  }
  .empty-drop-icon {
    font-size: 22px;
    line-height: 1;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .empty-dropzone strong {
    font-size: 12px;
    color: #e2e8f0;
  }
  .empty-drop-hint {
    font-size: 10px;
    color: #94a3b8;
    line-height: 1.4;
  }
  .empty-drop-btn {
    margin-top: 2px;
  }
  .asset-card {
    text-align: left;
    background: #192130;
    border: 1px solid #2a364b;
    border-radius: 6px;
    padding: 5px 6px;
    color: #e2e8f0;
    cursor: pointer;
  }
  .asset-card.selected {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    background: #1d2a40;
  }
  .asset-card-row {
    display: flex;
    gap: 6px;
    align-items: stretch;
    min-width: 0;
  }
  .asset-thumb {
    position: relative;
    flex: 0 0 74px;
    width: 74px;
    height: 46px;
    border-radius: 4px;
    overflow: hidden;
    background: #0b1018;
    border: 1px solid #2a364b;
  }
  .thumb-media {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .thumb-dur {
    position: absolute;
    right: 2px;
    bottom: 2px;
    padding: 0 3px;
    border-radius: 3px;
    background: rgba(4, 8, 14, 0.82);
    color: #e2e8f0;
    font-size: 9px;
    line-height: 14px;
  }
  .thumb-play {
    position: absolute;
    left: 3px;
    top: 2px;
    font-size: 9px;
    color: var(--mc-tungsten-amber, #f2a33c);
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
  }
  .asset-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .asset-card.quarantined {
    opacity: 0.72;
    border-style: dashed;
  }
  .asset-card.offline {
    border-color: var(--mc-danger, #ef6b6b);
  }
  .asset-top {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
  }
  .asset-id {
    font-weight: 600;
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .asset-meta {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-top: 4px;
    font-size: 10px;
    color: #94a3b8;
  }
  .status-pill.warn,
  .relink-warn {
    color: #fca5a5;
    font-weight: 600;
  }
  .pool-pill.isolated {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .range-hint {
    font-size: 11px;
    color: #94a3b8;
    line-height: 1.5;
  }
  .range-hint strong {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .source-inspector {
    flex: 0 1 165px;
    min-height: 120px;
    max-height: 58%;
    overflow-y: auto;
    border-top: 1px solid #263042;
    padding-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 11px;
  }
  .source-preview {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 5px;
    border-radius: 6px;
    background: #101622;
    border: 1px solid #263042;
  }
  .source-preview-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    color: #cbd5e1;
  }
  .preview-dims {
    font-size: 10px;
    color: #94a3b8;
  }
  .preview-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
    color: #cbd5e1;
  }
  .source-stage {
    display: flex;
    flex-direction: column;
    gap: 4px;
    border-radius: 4px;
    overflow: hidden;
    background: #060a10;
  }
  .source-media {
    width: 100%;
    max-height: 80px;
    object-fit: contain;
    display: block;
    background: #060a10;
  }
  .source-wave {
    width: 100%;
    height: 38px;
    object-fit: cover;
    display: block;
  }
  .source-audio {
    width: 100%;
    height: 28px;
  }
  .preview-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    font-size: 10px;
    color: #94a3b8;
  }
  .preview-loading,
  .preview-error {
    font-size: 10px;
    color: #94a3b8;
    padding: 4px 0;
  }
  .preview-error {
    color: #fca5a5;
  }
  .source-title {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .sha {
    color: #64748b;
    font-size: 10px;
  }
  .io-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .io-row label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: #94a3b8;
  }
  .io-row input {
    background: #0d1118;
    color: #e2e8f0;
    border: 1px solid #2e3b52;
    border-radius: 4px;
    padding: 4px;
  }
  .action-row {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
  .btn {
    background: #243045;
    color: #e2e8f0;
    border: 1px solid #394b6b;
    border-radius: 5px;
    padding: 4px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .btn.primary {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .btn.warn {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .guard-box,
  .relink-box {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px;
    border-radius: 6px;
    background: #1b2230;
    border: 1px solid #3f2d2e;
  }

  .asset-context-menu {
    position: fixed;
    z-index: 200;
    min-width: 170px;
    background: #1a2233;
    border: 1px solid #3b4c6b;
    border-radius: 8px;
    padding: 4px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
  }
  .asset-context-menu button {
    width: 100%;
    background: transparent;
    border: 0;
    color: #e2e8f0;
    text-align: left;
    font-size: 12px;
    padding: 7px 9px;
    border-radius: 5px;
    cursor: pointer;
  }
  .asset-context-menu button:hover:not(:disabled),
  .asset-context-menu button:focus-visible {
    background: #263145;
    outline: none;
  }
  .asset-context-menu button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .proxy-icon {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex: none;
    padding: 2px;
    border-radius: 5px;
    border: 1px solid var(--mc-border, #2e3641);
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
  }
  .proxy-icon.proxy { color: var(--mc-ok, #57c98a); border-color: rgba(87, 201, 138, 0.45); background: rgba(87, 201, 138, 0.12); }
  .proxy-icon.generating { color: var(--mc-tungsten-amber, #f2a33c); border-color: rgba(242, 163, 60, 0.45); background: rgba(242, 163, 60, 0.14); }
  .proxy-icon.original { color: #cbd5e1; }
  .proxy-icon.none { color: var(--mc-text-dim, #6f7a87); }
  .proxy-icon-progress { font-size: 9px; font-weight: 700; line-height: 1; }
  .proxy-icon.source { margin-left: auto; }
  .btn.icon-only { min-width: 26px; min-height: 26px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
  .btn.icon-text { display: inline-flex; align-items: center; gap: 5px; }
  .asset-context-menu button { display: inline-flex; align-items: center; gap: 6px; }
  @media (max-width: 1100px) {
    .media-bin {
      gap: 5px;
      padding: 7px;
    }
    .filters {
      gap: 4px;
    }
    .input,
    .select {
      padding: 4px 6px;
      font-size: 11px;
    }
    .asset-list {
      flex-basis: 90px;
      min-height: 58px;
    }
    .empty-dropzone {
      min-height: 100px;
      padding: 8px 6px;
    }
    .source-inspector {
      flex: 0 1 112px;
      min-height: 76px;
      max-height: 46%;
      gap: 4px;
      padding-top: 5px;
    }
  }

  .bin-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    padding: 3px;
    background: #0d1118;
    border: 1px solid #263042;
    border-radius: 7px;
  }
  .bin-tab {
    border: 1px solid transparent;
    background: transparent;
    color: #94a3b8;
    border-radius: 5px;
    padding: 5px 6px;
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }
  .bin-tab:hover {
    color: #e2e8f0;
  }
  .bin-tab.active {
    background: #1d2a40;
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: #f8fafc;
  }
  .text-panel-divider {
    height: 1px;
    background: #263042;
    margin: 4px 0;
  }
  .text-clip-panel {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .text-panel-hint {
    font-size: 10px;
    line-height: 1.45;
    color: #94a3b8;
    padding: 6px 7px;
    border: 1px solid #263042;
    border-radius: 6px;
    background: #101622;
  }
  .text-preset-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .text-preset-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px;
    border: 1px solid #2a364b;
    border-radius: 7px;
    background: #192130;
    color: #e2e8f0;
    text-align: left;
    cursor: pointer;
  }
  .text-preset-card:hover:not(:disabled),
  .text-preset-card:focus-visible {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    background: #1d2a40;
  }
  .text-preset-card:disabled {
    opacity: 0.6;
    cursor: progress;
  }
  .text-preset-preview {
    display: flex;
    min-height: 46px;
    padding: 5px 7px;
    border-radius: 5px;
    background: #080c12;
    overflow: hidden;
    box-sizing: border-box;
  }
  .text-preset-sample {
    display: inline-block;
    padding: 1px 4px;
    border-radius: 3px;
    line-height: 1.15;
    white-space: nowrap;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .text-preset-meta {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .text-preset-meta strong {
    font-size: 12px;
    color: #f1f5f9;
  }
  .text-preset-meta span {
    font-size: 10px;
    color: #94a3b8;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
