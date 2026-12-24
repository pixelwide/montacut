<script lang="ts">
  import {
    MARKER_COLORS,
    addMarker,
    addRangeMarker,
    colorHex,
    findNextMarker,
    findPreviousMarker,
    removeMarker,
    renameMarker,
    setMarkerColor,
    sortMarkers,
  } from '../../lib/editor/timelineMarkers.js';
  import {
    buildChapters,
    formatYouTubeChapters,
  } from '../../modules/marker-chapter-ui.mjs';

  interface UserMarkerItem {
    id: string;
    kind: 'point' | 'range';
    startFrame: number;
    endFrame: number;
    name: string;
    color: string;
    source?: string;
  }

  interface Props {
    markers?: UserMarkerItem[];
    playheadFrame?: number;
    totalFrames?: number;
    fps?: number;
    onMarkersChange?: (markers: UserMarkerItem[]) => void;
    onSeek?: (frame: number) => void;
  }

  let {
    markers = [],
    playheadFrame = 0,
    totalFrames = 0,
    fps = 30,
    onMarkersChange = () => {},
    onSeek = () => {},
  }: Props = $props();

  let newName = $state('');
  let newColor = $state('yellow');
  let rangeStart = $state<number | null>(null);
  let rangeEnd = $state<number | null>(null);
  let chapterText = $state('');

  const sorted = $derived(sortMarkers(markers));
  const effectiveRangeStart = $derived(rangeStart ?? playheadFrame);
  const effectiveRangeEnd = $derived(
    rangeEnd ?? Math.min(Math.max(effectiveRangeStart + Math.max(1, Math.round(fps)), effectiveRangeStart + 1), Math.max(1, totalFrames || effectiveRangeStart + Math.round(fps))),
  );

  function commit(next: UserMarkerItem[]) {
    onMarkersChange(sortMarkers(next));
  }

  function addPoint() {
    const res = addMarker(markers, {
      frame: playheadFrame,
      name: newName,
      color: newColor,
      source: 'user',
    }, { totalFrames: totalFrames || null });
    commit(res.markers);
    newName = '';
  }

  function addRange() {
    const start = Math.max(0, Math.round(effectiveRangeStart));
    const end = Math.max(start + 1, Math.round(effectiveRangeEnd));
    const res = addRangeMarker(markers, {
      startFrame: start,
      endFrame: totalFrames > 0 ? Math.min(end, totalFrames) : end,
      name: newName,
      color: newColor,
    }, { totalFrames: totalFrames || null });
    commit(res.markers);
    newName = '';
  }

  function rename(id: string, value: string) {
    commit(renameMarker(markers, id, value).markers);
  }

  function recolor(id: string, value: string) {
    commit(setMarkerColor(markers, id, value).markers);
  }

  function remove(id: string) {
    commit(removeMarker(markers, id).markers);
  }

  function jump(direction: 'prev' | 'next') {
    const found = direction === 'prev'
      ? findPreviousMarker(markers, playheadFrame)
      : findNextMarker(markers, playheadFrame);
    if (found) onSeek(found.startFrame);
  }

  function updateChapters() {
    try {
      const seconds = Math.max(0, (totalFrames || 0) / Math.max(1, fps));
      const chapterMarkers = sorted.map((m) => ({
        id: m.id,
        type: m.kind === 'range' ? 'range' : 'point',
        kind: 'chapter',
        time: m.startFrame / Math.max(1, fps),
        start: m.startFrame / Math.max(1, fps),
        end: m.endFrame / Math.max(1, fps),
        label: m.name || m.id,
        color: colorHex(m.color),
      }));
      const chapters = (buildChapters as any)(chapterMarkers, {
        duration: seconds > 0 ? seconds : null,
        minChapterLength: 1,
        mergeShort: false,
      });
      chapterText = (formatYouTubeChapters as any)(chapters);
    } catch {
      chapterText = '';
    }
  }

  $effect(() => {
    void sorted.length;
    void totalFrames;
    void fps;
    void markers;
    updateChapters();
  });

  async function copyChapterText() {
    try {
      await navigator.clipboard?.writeText(chapterText);
    } catch {
      /* clipboard unavailable */
    }
  }
</script>

<section class="card user-markers-panel" data-testid="user-markers-panel">
  <div class="row-head">
    <h4>사용자 마커 · 챕터</h4>
    <span class="marker-count" data-testid="user-marker-count">{sorted.length}개</span>
  </div>

  <div class="marker-add-grid">
    <label class="beat-field">
      이름
      <input
        type="text"
        bind:value={newName}
        maxlength="60"
        placeholder="마커 이름"
        data-testid="user-marker-name-input"
      />
    </label>
    <label class="beat-field">
      색상
      <select bind:value={newColor} data-testid="user-marker-color-select">
        {#each MARKER_COLORS as c (c.id)}
          <option value={c.id}>{c.label}</option>
        {/each}
      </select>
    </label>
  </div>

  <div class="btn-row beat-actions">
    <button type="button" class="btn primary" onclick={addPoint} data-testid="user-marker-add-point">
      현재 헤드({playheadFrame}f)에 점 마커
    </button>
    <button type="button" class="btn" onclick={() => jump('prev')} data-testid="user-marker-prev">◀ 이전</button>
    <button type="button" class="btn" onclick={() => jump('next')} data-testid="user-marker-next">다음 ▶</button>
  </div>

  <div class="marker-range-grid">
    <label class="beat-field">
      범위 시작
      <input
        type="number"
        min="0"
        value={effectiveRangeStart}
        oninput={(e) => (rangeStart = Math.max(0, Math.round(Number((e.currentTarget as HTMLInputElement).value) || 0)))}
        data-testid="user-marker-range-start"
      />
    </label>
    <label class="beat-field">
      범위 끝
      <input
        type="number"
        min="1"
        value={effectiveRangeEnd}
        oninput={(e) => (rangeEnd = Math.max(1, Math.round(Number((e.currentTarget as HTMLInputElement).value) || 1)))}
        data-testid="user-marker-range-end"
      />
    </label>
    <button type="button" class="btn" onclick={addRange} data-testid="user-marker-add-range">
      범위 마커 추가
    </button>
  </div>

  {#if sorted.length === 0}
    <div class="empty">사용자 마커가 없습니다. 현재 재생헤드에 점/범위 마커를 추가하세요.</div>
  {:else}
    <div class="user-marker-list" data-testid="user-marker-list">
      {#each sorted as marker (marker.id)}
        <div class="user-marker-row" data-testid={`user-marker-row-${marker.id}`} data-marker-kind={marker.kind}>
          <button
            type="button"
            class="marker-jump"
            style={`border-left-color:${colorHex(marker.color)}`}
            onclick={() => onSeek(marker.startFrame)}
            title="재생헤드 이동"
          >
            {marker.kind === 'range' ? '▭' : '◆'} {marker.startFrame}{marker.kind === 'range' ? `–${marker.endFrame}` : ''}f
          </button>
          <input
            type="text"
            value={marker.name}
            maxlength="60"
            aria-label="마커 이름"
            onchange={(e) => rename(marker.id, (e.currentTarget as HTMLInputElement).value)}
          />
          <select
            value={marker.color}
            aria-label="마커 색상"
            onchange={(e) => recolor(marker.id, (e.currentTarget as HTMLSelectElement).value)}
          >
            {#each MARKER_COLORS as c (c.id)}
              <option value={c.id}>{c.label}</option>
            {/each}
          </select>
          <button type="button" class="btn danger" onclick={() => remove(marker.id)} aria-label="마커 삭제">삭제</button>
        </div>
      {/each}
    </div>
  {/if}

  <div class="chapter-preview">
    <div class="row-head">
      <h5>챕터 텍스트</h5>
      <button type="button" class="btn" onclick={copyChapterText} data-testid="user-chapters-copy">복사</button>
    </div>
    <pre data-testid="user-chapters-text">{chapterText || '챕터 텍스트 없음'}</pre>
  </div>
</section>

<style>
  .user-markers-panel {
    display: grid;
    gap: 8px;
    margin-top: 10px;
  }
  .marker-count {
    font-size: 11px;
    color: var(--mc-text-muted, #9aa5b1);
  }
  .marker-add-grid,
  .marker-range-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    align-items: end;
  }
  .marker-range-grid {
    grid-template-columns: 1fr 1fr auto;
  }
  .user-marker-list {
    display: grid;
    gap: 4px;
    max-height: 180px;
    overflow: auto;
  }
  .user-marker-row {
    display: grid;
    grid-template-columns: auto 1fr auto auto;
    gap: 4px;
    align-items: center;
  }
  .user-marker-row input,
  .user-marker-row select,
  .marker-add-grid input,
  .marker-add-grid select,
  .marker-range-grid input {
    min-width: 0;
    font-size: 11px;
    background: var(--mc-neutral-800, #161b22);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: 4px;
    padding: 3px 5px;
  }
  .marker-jump {
    border: 1px solid var(--mc-border, #2e3641);
    border-left: 3px solid #f5c518;
    background: var(--mc-neutral-800, #161b22);
    color: var(--mc-text, #e9edf2);
    border-radius: 4px;
    padding: 3px 6px;
    font-size: 10px;
    cursor: pointer;
    white-space: nowrap;
  }
  .chapter-preview pre {
    margin: 4px 0 0;
    max-height: 120px;
    overflow: auto;
    white-space: pre-wrap;
    font-size: 11px;
    color: var(--mc-text-muted, #9aa5b1);
    background: var(--mc-neutral-900, #0f141a);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: 6px;
    padding: 6px;
  }
</style>
