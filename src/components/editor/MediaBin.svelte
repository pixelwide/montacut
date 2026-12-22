<script lang="ts">
  import {
    assetDurationFrames,
    normalizeSourceRangeToAssetGrid,
  } from '../../lib/editor/sourceEditIntents';
  import { formatTimecode, makeTimeRange } from '../../lib/editor/timelineMath';
  import type { JsonFps, JsonMediaAsset, JsonProject } from '../../lib/editor/types';
  import { reconcileAssetStatus } from '../../lib/editor/audioAlign';
  import { isGuideAudioRole } from '../../lib/editor/externalDrop';

  interface Props {
    project: JsonProject;
    playheadFrame: number;
    selectedTrackId: string | null;
    selectedClipIds: string[];
    /** Shared with the shell top picker and the keyboard replace path (single source of truth). */
    sourceAssetId: string;
    /** Explicit source In/Out frames; null = whole asset. */
    sourceRangeFrames: { start: number; end: number } | null;
    onSourceSelect: (assetId: string) => void;
    onSourceRangeChange: (range: { start: number; end: number } | null) => void;
    /** Same entry point as the keyboard replace shortcut. */
    onReplaceSelected: () => void;
    onCommand: (cmd: unknown) => void;
    onRelink: (assetId: string, candidatePath: string, dryRun: boolean, acceptHashMismatch?: boolean) => void;
    onSoundAlign?: (clipIds: string[]) => void;
    onImportPaths?: (paths: string[]) => void;
    onImportDialog?: () => void;
  }

  let {
    project,
    playheadFrame,
    selectedTrackId,
    selectedClipIds,
    sourceAssetId,
    sourceRangeFrames,
    onSourceSelect,
    onSourceRangeChange,
    onReplaceSelected,
    onCommand,
    onRelink,
    onSoundAlign,
    onImportPaths,
    onImportDialog,
  }: Props = $props();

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

  const fps: JsonFps = $derived(project.timeline.sequence.fps);

  const selectedAsset = $derived(
    project.assets.find((a) => a.asset_id === sourceAssetId) ?? project.assets[0] ?? null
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
  onkeydown={(e) => {
    if (e.key === 'Escape') assetContextMenu = null;
  }}
/>
<aside class="panel media-bin" data-testid="media-bin">
  <header class="panel-header">
    <h3>미디어</h3>
    <div class="panel-head-actions">
      <span class="count-pill">{filteredAssets.length} / {project.assets.length}</span>
      <button
        type="button"
        class="btn import-btn"
        data-testid="media-import-btn"
        title="영상·음원 가져오기 (파일을 여기로 끌어다 놓아도 됩니다)"
        onclick={triggerImportPicker}
      >
        가져오기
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

  <div class="filters">
    <input
      type="search"
      bind:value={search}
      placeholder="자산 ID / 경로 검색..."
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
    {#each filteredAssets as asset (asset.asset_id)}
      <button
        type="button"
        class="asset-card"
        class:selected={selectedAsset?.asset_id === asset.asset_id}
        class:quarantined={asset.pool_status !== 'active_valid'}
        class:offline={asset.status !== 'online'}
        draggable="true"
        ondragstart={(e) => handleDragStart(e, asset)}
        onclick={() => selectAsset(asset)}
        oncontextmenu={(e) => openAssetContextMenu(e, asset)}
      >
        <div class="asset-top">
          <span class="asset-id">{asset.asset_id}</span>
          <span class="badge kind">{asset.media_kind}</span>
          <span class="badge role">{asset.role}</span>
        </div>
        <div class="asset-meta">
          <span class="status-pill" class:warn={asset.status !== 'online'}>
            {reconcileAssetStatus(asset.status, []).label}
          </span>
          <span class="pool-pill" class:isolated={asset.pool_status !== 'active_valid'}>
            {asset.pool_status}
          </span>
          <span class="dur">{formatTimecode(asset.duration.num, fps)}</span>
        </div>
      </button>
    {/each}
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
        onclick={() => {
          const ids = assetContextMenu?.clipIds ?? [];
          assetContextMenu = null;
          onSoundAlign?.(ids);
        }}
      >
        사운드 위치 정렬
      </button>
    </div>
  {/if}

  {#if selectedAsset}
    <section class="source-inspector">
      <div class="source-title">
        <strong>{selectedAsset.asset_id}</strong>
        <code class="sha">{selectedAsset.content_sha256.slice(0, 19)}</code>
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
          <button type="button" class="btn" onclick={() => onSourceRangeChange(null)}>
            범위 해제
          </button>
        {/if}
      </div>
      <div class="range-hint" data-testid="source-range-hint" role="status">
        {sourceInFrame}–{sourceOutFrame}f ({Math.max(0, sourceOutFrame - sourceInFrame)}f)
        {#if sourceOutFrame - sourceInFrame > Math.max(1, project.timeline.sequence.target_duration.num - playheadFrame)}
          · <strong>시퀀스 끝에 맞춰 잘림</strong>
        {/if}
        {#if targetClip}
          · 대상 {targetClip.clip_id} {targetFrames}f
          {#if sourceOutFrame - sourceInFrame < targetFrames}
            · <strong>대상보다 짧아 교체 불가</strong>
          {/if}
          {#if targetHardLocked}
            · <strong>HARD_LOCK 보호 중</strong>
          {/if}
        {:else}
          · 교체할 클립을 선택하세요
        {/if}
      </div>
      <div class="action-row">
        <button type="button" class="btn" onclick={triggerInsert}>삽입</button>
        <button type="button" class="btn" onclick={triggerOverwrite}>덮어쓰기</button>
        <button
          type="button"
          class="btn"
          disabled={selectedClipIds.length === 0}
          onclick={onReplaceSelected}
          data-testid="replace-selected-btn"
        >
          교체
        </button>
      </div>

      {#if selectedAsset.pool_status !== 'active_valid'}
        <div class="guard-box">
          <span>풀 상태: {selectedAsset.pool_status} ({selectedAsset.quarantine_reason ?? '제한'})</span>
          <button
            type="button"
            class="btn warn"
            onclick={() => triggerPromote(selectedAsset.asset_id)}
          >
            승격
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
              class="btn"
              onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, true)}
            >
              Dry-Run 검사
            </button>
            <button
              type="button"
              class="btn primary"
              onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, false)}
            >
              원본 재연결
            </button>
          </div>
          {#if selectedAsset.status === 'hash_mismatch'}
            <div class="action-row">
              <button
                type="button"
                class="btn warn"
                onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, true, true)}
              >
                해시·타임베이스 갱신 검사
              </button>
              <button
                type="button"
                class="btn warn"
                onclick={() => onRelink(selectedAsset.asset_id, relinkCandidatePath, false, true)}
              >
                해시·타임베이스 갱신 후 재연결
              </button>
            </div>
          {/if}
        </div>
      {/if}
    </section>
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
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .asset-card {
    text-align: left;
    background: #192130;
    border: 1px solid #2a364b;
    border-radius: 6px;
    padding: 7px 8px;
    color: #e2e8f0;
    cursor: pointer;
  }
  .asset-card.selected {
    border-color: #60a5fa;
    background: #1d2a40;
  }
  .asset-card.quarantined {
    opacity: 0.72;
    border-style: dashed;
  }
  .asset-card.offline {
    border-color: #ef4444;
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
  .badge {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 4px;
    background: #273247;
    color: #cbd5e1;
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
    color: #fcd34d;
  }
  .range-hint {
    font-size: 11px;
    color: #94a3b8;
    line-height: 1.5;
  }
  .range-hint strong {
    color: #fbbf24;
  }
  .source-inspector {
    border-top: 1px solid #263042;
    padding-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 11px;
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
    background: #1d4ed8;
    border-color: #3b82f6;
  }
  .btn.warn {
    background: #78350f;
    border-color: #f59e0b;
    color: #fef3c7;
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
</style>
