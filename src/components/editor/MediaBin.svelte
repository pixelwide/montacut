<script lang="ts">
  import { formatTimecode, makeTimeRange } from '../../lib/editor/timelineMath';
  import type { JsonFps, JsonMediaAsset, JsonProject } from '../../lib/editor/types';

  interface Props {
    project: JsonProject;
    playheadFrame: number;
    selectedTrackId: string | null;
    selectedClipIds: string[];
    onCommand: (cmd: unknown) => void;
    onRelink: (assetId: string, candidatePath: string, dryRun: boolean) => void;
  }

  let {
    project,
    playheadFrame,
    selectedTrackId,
    selectedClipIds,
    onCommand,
    onRelink,
  }: Props = $props();

  let search = $state('');
  let roleFilter = $state('all');
  let poolFilter = $state('all');
  let selectedAssetId = $state<string | null>(null);
  let sourceInFrame = $state(0);
  let sourceOutFrame = $state(60);
  let relinkCandidatePath = $state('');

  const fps: JsonFps = $derived(project.timeline.sequence.fps);

  const selectedAsset = $derived(
    project.assets.find((a) => a.asset_id === selectedAssetId) ?? project.assets[0] ?? null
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
    selectedAssetId = asset.asset_id;
    sourceInFrame = 0;
    sourceOutFrame = Math.min(60, Math.max(1, asset.duration.num));
    relinkCandidatePath = asset.rel_path;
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

  function triggerInsert() {
    if (!selectedAsset) return;
    const start = Math.max(0, sourceInFrame);
    const end = Math.max(start + 1, Math.min(selectedAsset.duration.num, sourceOutFrame));
    onCommand({
      InsertClip: {
        track_id: targetTrack(),
        at_time: { num: playheadFrame, timebase: fps.num, rate_den: fps.den },
        asset_id: selectedAsset.asset_id,
        src_range: makeTimeRange(start, end, fps),
        new_clip_id: nextClipId('clp_ins'),
        role_hint: selectedAsset.role,
        ripple_override: null,
      },
    });
  }

  function triggerOverwrite() {
    if (!selectedAsset) return;
    const start = Math.max(0, sourceInFrame);
    const end = Math.max(start + 1, Math.min(selectedAsset.duration.num, sourceOutFrame));
    const dur = end - start;
    onCommand({
      OverwriteClip: {
        track_id: targetTrack(),
        tl_range: makeTimeRange(playheadFrame, playheadFrame + dur, fps),
        asset_id: selectedAsset.asset_id,
        src_range: makeTimeRange(start, end, fps),
        new_clip_id: nextClipId('clp_ovw'),
        role_hint: selectedAsset.role,
      },
    });
  }

  function triggerReplaceSelected() {
    if (!selectedAsset || selectedClipIds.length === 0) return;
    const targetClip = project.timeline.clips.find((c) => c.clip_id === selectedClipIds[0]);
    if (!targetClip) return;
    const dur = Math.max(1, targetClip.tl_range.end.num - targetClip.tl_range.start.num);
    const sIn = Math.max(0, sourceInFrame);
    onCommand({
      ReplaceSameLength: {
        target_clip_id: targetClip.clip_id,
        new_clip_id: nextClipId('clp_rep'),
        new_asset_id: selectedAsset.asset_id,
        new_src_range: makeTimeRange(sIn, sIn + dur, fps),
        new_speed: null,
        speed_approved: false,
        new_audio_muted: selectedAsset.media_kind === 'video' ? true : null,
      },
    });
  }

  function triggerPromote(assetId: string) {
    onCommand({ PromoteAsset: { asset_id: assetId } });
  }

  function handleDragStart(ev: DragEvent, asset: JsonMediaAsset) {
    selectAsset(asset);
    const start = 0;
    const end = Math.min(60, Math.max(1, asset.duration.num));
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

<aside class="panel media-bin" data-testid="media-bin">
  <header class="panel-header">
    <h3>소스함 (Media Bin)</h3>
    <span class="count-pill">{filteredAssets.length} / {project.assets.length}</span>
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
        <option value="all">모든 풀</option>
        <option value="active_valid">active_valid</option>
        <option value="reserve_unselected">reserve_unselected</option>
        <option value="unusable_quarantined">unusable_quarantined</option>
        <option value="reference_isolated">reference_isolated</option>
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
      >
        <div class="asset-top">
          <span class="asset-id">{asset.asset_id}</span>
          <span class="badge kind">{asset.media_kind}</span>
          <span class="badge role">{asset.role}</span>
        </div>
        <div class="asset-meta">
          <span class="status-pill" class:warn={asset.status !== 'online'}>
            {asset.status}
          </span>
          <span class="pool-pill" class:isolated={asset.pool_status !== 'active_valid'}>
            {asset.pool_status}
          </span>
          <span class="dur">{formatTimecode(asset.duration.num, fps)}</span>
        </div>
      </button>
    {/each}
  </div>

  {#if selectedAsset}
    <section class="source-inspector">
      <div class="source-title">
        <strong>{selectedAsset.asset_id}</strong>
        <code class="sha">{selectedAsset.content_sha256.slice(0, 19)}</code>
      </div>
      <div class="io-row">
        <label>
          In(f)
          <input type="number" bind:value={sourceInFrame} min="0" max={selectedAsset.duration.num} />
        </label>
        <label>
          Out(f)
          <input type="number" bind:value={sourceOutFrame} min="1" max={selectedAsset.duration.num} />
        </label>
      </div>
      <div class="action-row">
        <button type="button" class="btn" onclick={triggerInsert}>삽입</button>
        <button type="button" class="btn" onclick={triggerOverwrite}>덮어쓰기</button>
        <button
          type="button"
          class="btn"
          disabled={selectedClipIds.length === 0}
          onclick={triggerReplaceSelected}
        >
          동일길이 교체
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
            active_valid 명시 승격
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
</style>
