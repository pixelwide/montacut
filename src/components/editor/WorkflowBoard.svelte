<script lang="ts">
  import { onDestroy } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { createPreviewFailures, DEFECT_CHIPS, DEFECT_CHIP_IDS, CUT_STATE_LABELS, STAGE_LABELS } from '../../modules/montacut-workflow.mjs';

  interface Props {
    workflow: any;
    timelineSlots: any[];
    counts: any;
    hoveredSlotId: string | null;
    activeSlotId: string | null;
    playheadFrame: number;
    busy: boolean;
    outputReady?: boolean;
    deliverGate?: { ok: boolean; reasons: string[] };
    onHover: (slotId: string | null) => void;
    onSeek: (frame: number) => void;
    onAction: (action: Record<string, unknown>) => void;
    onDownloadHandoff: () => void;
    onClose: () => void;
  }

  let {
    workflow,
    timelineSlots,
    counts,
    hoveredSlotId,
    activeSlotId,
    playheadFrame,
    busy,
    outputReady = true,
    deliverGate = { ok: true, reasons: [] },
    onHover,
    onSeek,
    onAction,
    onDownloadHandoff,
    onClose,
  }: Props = $props();

  let defectDrafts: Record<string, string[]> = $state({});
  let memoDrafts: Record<string, string> = $state({});
  let expandedSlotId: string | null = $state(null);
  let selectedPreviewVersions: Record<string, number> = $state({});

  function toggleDefect(slotId: string, chipId: string) {
    const current = defectDrafts[slotId] ?? [];
    defectDrafts = {
      ...defectDrafts,
      [slotId]: current.includes(chipId) ? current.filter((id: string) => id !== chipId) : [...current, chipId],
    };
  }
  function draftDefects(slotId: string) {
    return defectDrafts[slotId] ?? [];
  }
  function draftMemo(slotId: string) {
    return memoDrafts[slotId] ?? '';
  }
  function hasRevisionDraft(slotId: string) {
    return draftDefects(slotId).length > 0 || draftMemo(slotId).trim().length > 0;
  }
  function stateLabel(value: unknown) {
    return (CUT_STATE_LABELS as Record<string, string>)[String(value)] ?? String(value);
  }
  function stageLabel(value: unknown) {
    return (STAGE_LABELS as Record<string, string>)[String(value)] ?? String(value);
  }
  function maxReg() {
    return workflow.maxRegenerations ?? 3;
  }
  function isPassed(cut: any) {
    return cut.state === 'approved' || cut.state === 'fallback';
  }
  function mediaUrl(value: unknown) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const raw = value.trim();
    if (/^(data:|https?:\/\/|blob:|\/(?!\/))/i.test(raw)) return raw;
    const path = raw.split(/[?#]/, 1)[0];
    return '/media/' + path.split('/').map((seg) => encodeURIComponent(seg)).join('/') + raw.slice(path.length);
  }
  const failedImages = createPreviewFailures(new SvelteSet<string>());
  onDestroy(failedImages.destroy);
  function mediaKind(value: unknown) {
    if (typeof value !== 'string') return 'unknown';
    const raw = value.trim();
    const mime = /^(?:data:|blob:)(image|video|audio)\//i.exec(raw);
    if (mime) return mime[1].toLowerCase();
    if (/^data:/i.test(raw)) return 'unknown';
    const path = raw.split(/[?#]/, 1)[0];
    if (/\.(png|jpe?g|webp|gif|bmp|svg|avif|heic|tiff?)$/i.test(path)) return 'image';
    if (/\.(mp4|mov|webm|m4v|mkv|avi|mpe?g|ts|ogv|m3u8)$/i.test(path)) return 'video';
    if (/\.(wav|mp3|aac|m4a|ogg|flac|opus|aiff?|wma|weba)$/i.test(path)) return 'audio';
    return 'unknown';
  }
  function isPlaceholderThumb(value: unknown) {
    return typeof value === 'string' && /^data:image\/svg\+xml/i.test(value.trim());
  }
  function isImageThumb(value: unknown) {
    return mediaKind(value) === 'image' && !failedImages.has(mediaUrl(value) ?? '');
  }
  function isPlayablePreview(value: unknown) {
    const kind = mediaKind(value);
    return kind === 'video' || (kind === 'unknown' && mediaUrl(value) !== null && !/^data:/i.test(String(value).trim()));
  }
  function previewImageSource(thumbnail: unknown, file: unknown) {
    const url = mediaUrl(thumbnail);
    const thumbKind = mediaKind(thumbnail);
    const thumbFailed = Boolean(url && failedImages.has(url));
    const realThumb = Boolean(url && !thumbFailed && ['image', 'unknown'].includes(thumbKind) && !isPlaceholderThumb(thumbnail));
    if (realThumb) return url;
    if (isImageThumb(file)) return mediaUrl(file);
    const fileUrl = mediaUrl(file);
    const fileImageFailed = mediaKind(file) === 'image' && Boolean(fileUrl && failedImages.has(fileUrl));
    if (url && !thumbFailed && thumbKind === 'image' && isPlaceholderThumb(thumbnail) && !isPlayablePreview(file) && !fileImageFailed) return url;
    return null;
  }
  function imageFailed(event: Event) {
    const src = (event.currentTarget as HTMLImageElement).getAttribute('src');
    if (src) failedImages.add(src);
  }
  const failedVideos = createPreviewFailures(new SvelteSet<string>());
  onDestroy(failedVideos.destroy);
  function videoFailed(event: Event) {
    const src = (event.currentTarget as HTMLVideoElement).getAttribute('src');
    if (src) failedVideos.add(src);
  }
  function previewVideoSource(preview: { file?: unknown; thumbnail?: unknown }) {
    for (const candidate of [preview.file, preview.thumbnail]) {
      const url = mediaUrl(candidate);
      if (url && !failedVideos.has(url) && isPlayablePreview(candidate)) return url;
    }
    return null;
  }
  function hasPreviewMedia(value: unknown) {
    const url = mediaUrl(value);
    if (!url || isPlaceholderThumb(value)) return false;
    const kind = mediaKind(value);
    return kind === 'image' || kind === 'video' || kind === 'unknown';
  }
  function previewFailed(preview: { file?: unknown; thumbnail?: unknown }) {
    const candidates = [preview.file, preview.thumbnail].filter(hasPreviewMedia);
    if (candidates.length === 0) return false;
    return candidates.every((candidate) => {
      const url = mediaUrl(candidate);
      if (!url) return true;
      const kind = mediaKind(candidate);
      if (kind === 'image') return failedImages.has(url);
      if (kind === 'video') return failedVideos.has(url);
      return failedImages.has(url) && failedVideos.has(url);
    });
  }
  function previewAsset(cut: any) {
    const slot = slotOf(cut.slotId);
    const versions = cut.versions ?? [];
    const selectedIndex = selectedPreviewVersions[cut.slotId];
    const selected = Number.isInteger(selectedIndex) ? versions[selectedIndex] : null;
    return {
      thumbnail: selected ? (selected.thumbnail ?? null) : (slot?.previewThumbnail ?? null),
      file: selected ? (selected.file ?? null) : (slot?.previewFile ?? null),
      version: selected ? (selected.version ?? cut.version) : cut.version,
    };
  }
  function previewThumbSource(preview: any) {
    return previewImageSource(preview.thumbnail, preview.file);
  }
  function cutThumbnailPoster(slotId: unknown, version: unknown, file: unknown) {
    if (typeof slotId !== 'string' || !slotId.trim()) return undefined;
    if (typeof file !== 'string' || !file.trim()) return undefined;
    const v = Number.isInteger(version) ? Number(version) : 0;
    return `/api/workflow/cut-thumbnail?slotId=${encodeURIComponent(slotId)}&v=${v}&file=${encodeURIComponent(file)}`;
  }
  function togglePreview(cut: any) {
    expandedSlotId = expandedSlotId === cut.slotId ? null : cut.slotId;
  }
  const expandedCut = $derived(expandedSlotId ? workflow.cuts.find((c: any) => c.slotId === expandedSlotId) ?? null : null);
  const expandedPreview = $derived(expandedCut ? previewAsset(expandedCut) : null);
  function slotOf(slotId: string) {
    return timelineSlots.find((s) => s.slotId === slotId);
  }
  function slotDisplayLabel(slotId: string): string {
    const idx = timelineSlots.findIndex((s) => s.slotId === slotId);
    if (idx >= 0) return `슬롯 ${idx + 1}`;
    const cutIdx = workflow.cuts.findIndex((c: any) => c.slotId === slotId);
    return cutIdx >= 0 ? `컷 ${cutIdx + 1}` : '슬롯';
  }
</script>

<section
  class="workflow-board"
  aria-label="컷 보드와 슬롯 도크"
  data-testid="workflow-board"
  data-stage={workflow.stage}
>
  <header class="wb-head">
    <div>
      <strong>몬타컷 워크플로우 · {stageLabel(workflow.stage)}</strong>
      <span class="wb-sub">슬롯 ID 1:1 · 통과(승인 폴백 포함)만 타임라인 자동 배치 · 미통과 해치 플레이스홀더</span>
    </div>
    <div class="wb-head-actions">
      <span class="wb-gate" data-testid="workflow-gate-summary">
        마감 {outputReady && workflow.finalize?.done ? '확정' : '대기'} · 납품 {outputReady && workflow.deliver?.done ? '완료' : '대기'}
      </span>
      <button
        type="button"
        class="wb-btn"
        data-testid="workflow-finalize-btn"
        disabled={busy || !(counts.total > 0 && counts.approved === counts.total && counts.queued === 0) || workflow.finalize?.done}
        title="사람이 최종 마감을 확정합니다"
        onclick={() => onAction({ action: 'finalize', actor: 'human' })}
      >
        최종 마감(사람)
      </button>
      <button
        type="button"
        class="wb-btn"
        data-testid="workflow-deliver-btn"
        data-deliver-gate-ok={deliverGate.ok ? 'true' : 'false'}
        data-deliver-locked={!deliverGate.ok ? 'true' : 'false'}
        data-deliver-reasons={deliverGate.reasons.join(' · ')}
        disabled={busy || !outputReady || !workflow.finalize?.done || !deliverGate.ok || workflow.deliver?.done}
        title={workflow.deliver?.done
          ? '납품 완료'
          : deliverGate.ok
            ? '마감 확정 · W4 출력/검증 PASS · 리비전 일치 — 사람이 납품을 확정할 수 있습니다'
            : `납품 잠금: ${deliverGate.reasons.join(' · ')}`}
        onclick={() => onAction({ action: 'deliver', actor: 'human' })}
      >
        납품 확정(사람)
      </button>
      {#if workflow.finalize?.done && !workflow.deliver?.done && !deliverGate.ok}
        <span class="wb-gate-lock" data-testid="workflow-deliver-lock" title={deliverGate.reasons.join(' · ')}>납품 잠금</span>
      {/if}
      <button
        type="button"
        class="wb-btn"
        data-testid="workflow-handoff-btn"
        onclick={onDownloadHandoff}
      >
        handoff.json
      </button>
      <button type="button" class="wb-btn ghost" data-testid="workflow-board-close" onclick={onClose}>
        닫기
      </button>
    </div>
  </header>

  <div class="wb-body">
    <section class="cut-board" aria-label="컷 보드" data-testid="workflow-cut-board">
      <h4>컷 보드 <span>{counts.total}컷</span></h4>
      {#if workflow.cuts.length === 0}
        <div class="wb-empty">
          아직 컷이 없습니다. 상단 <strong>합성 컷</strong> 버튼으로 6개 상태를 채우거나 API로 컷을 추가하세요.
        </div>
      {:else}
        <div class="cut-grid">
          {#each workflow.cuts as cut (cut.slotId)}
            {@const hovered = hoveredSlotId === cut.slotId}
            {@const active = activeSlotId === cut.slotId}
            {@const passed = isPassed(cut)}
            {@const max = maxReg()}
            {@const preview = previewAsset(cut)}
            {@const previewShown = ['review_pending', 'approved', 'fallback'].includes(cut.state)}
            {@const thumbSrc = previewImageSource(preview.thumbnail, preview.file)}
            {@const videoSrc = previewVideoSource(preview)}
            {@const previewState = previewShown ? (thumbSrc || videoSrc ? 'shown' : previewFailed(preview) ? 'failed' : 'still') : 'none'}
            <article
              class="cut-card"
              class:hovered
              class:active
              class:passed
              data-testid={`cut-card-${cut.slotId}`}
              data-slot-id={cut.slotId}
              data-cut-id={cut.cutId}
              data-state={cut.state}
              data-hovered={hovered ? 'true' : 'false'}
              data-active={active ? 'true' : 'false'}
              onmouseenter={() => onHover(cut.slotId)}
              onmouseleave={() => onHover(null)}
              onclick={() => {
                const slot = slotOf(cut.slotId);
                if (slot) onSeek(slot.startFrame);
              }}
            >
              <div class="cut-card-head">
                <span class="slot-id" data-testid={`cut-slot-id-${cut.slotId}`}>{slotDisplayLabel(cut.slotId)}</span>
                <span class="state-badge state-{cut.state}" data-testid={`cut-state-${cut.slotId}`}>
                  {stateLabel(cut.state)}
                </span>
              </div>
              <button
                type="button"
                class="cut-preview"
                data-testid={`cut-preview-${cut.slotId}`}
                data-thumbnail={previewState}
                aria-label={`${slotDisplayLabel(cut.slotId)} 프리뷰 ${expandedSlotId === cut.slotId ? '닫기' : '확대'}`}
                onclick={(e) => { e.stopPropagation(); togglePreview(cut); }}
              >
                {#if previewShown && thumbSrc}
                  <img src={thumbSrc} onerror={imageFailed} alt={`${slotDisplayLabel(cut.slotId)} 검수 프리뷰`} />
                {:else if previewShown && videoSrc}
                  <!-- svelte-ignore a11y_media_has_caption -->
                  <video onerror={videoFailed} class="preview-video-thumb" src={videoSrc} poster={cutThumbnailPoster(cut.slotId, preview.version, preview.file)} muted playsinline preload="metadata" aria-label={`${slotDisplayLabel(cut.slotId)} 검수 프리뷰`}></video>
                {:else if previewShown && previewState === 'failed'}
                  <span class="preview-failed" data-testid={`cut-preview-failed-${cut.slotId}`} role="status">
                    <strong>로드 실패</strong>
                    <small>{String(preview.file ?? preview.thumbnail ?? '미디어').split('/').at(-1)}</small>
                  </span>
                {:else if previewShown}
                  <span class="preview-still">STILL · {preview.thumbnail ? String(preview.thumbnail).split('/').at(-1) : '프리뷰 자산'}</span>
                {:else if cut.state === 'generating' || cut.state === 'regenerating'}
                  <span class="preview-hatch"><strong>{stateLabel(cut.state)}</strong><small>생성 중</small></span>
                {:else}
                  <span class="preview-hatch"><strong>HATCH</strong><small>{stateLabel(cut.state)}</small></span>
                {/if}
              </button>
              <div class="cut-title">{cut.title}</div>
              <div class="cut-meta">
                <span>beat {cut.beatIndex}</span>
                <span>{cut.durationFrames}f</span>
                <span>v{cut.version}</span>
                <span>재생성 {cut.revisionCount}/{max}</span>
              </div>

              {#if cut.state === 'unborn'}
                <button
                  type="button"
                  class="wb-btn primary"
                  data-testid={`cut-request-generation-${cut.slotId}`}
                  disabled={busy}
                  onclick={(e) => { e.stopPropagation(); onAction({ action: 'request_generation', slotId: cut.slotId }); }}
                >생성 요청</button>
              {:else if cut.state === 'generating' || cut.state === 'regenerating'}
                <div class="cut-loop-note">
                  {cut.state === 'regenerating' ? '수정 요청 재투입 · 같은 슬롯 새 버전 대기' : '생성 큐 대기'}
                </div>
                <button
                  type="button"
                  class="wb-btn primary"
                  data-testid={`cut-complete-generation-${cut.slotId}`}
                  disabled={busy}
                  onclick={(e) => { e.stopPropagation(); onAction({ action: 'complete_generation', slotId: cut.slotId }); }}
                >생성 완료(합성)</button>
              {:else if cut.state === 'review_pending'}
                <div class="defect-chips" role="group" aria-label={`${slotDisplayLabel(cut.slotId)} 결함 칩`}>
                  {#each DEFECT_CHIPS as chip (chip.id)}
                    <button
                      type="button"
                      class="defect-chip"
                      class:selected={draftDefects(cut.slotId).includes(chip.id)}
                      data-testid={`defect-chip-${cut.slotId}-${chip.id}`}
                      aria-pressed={draftDefects(cut.slotId).includes(chip.id)}
                      onclick={(e) => { e.stopPropagation(); toggleDefect(cut.slotId, chip.id); }}
                    >{chip.label}</button>
                  {/each}
                </div>
                <input
                  class="revision-memo"
                  type="text"
                  placeholder="수정 메모"
                  aria-label={`${slotDisplayLabel(cut.slotId)} 수정 메모`}
                  data-testid={`revision-memo-${cut.slotId}`}
                  value={draftMemo(cut.slotId)}
                  onclick={(e) => e.stopPropagation()}
                  oninput={(e) => { memoDrafts = { ...memoDrafts, [cut.slotId]: e.currentTarget.value }; }}
                />
                <div class="cut-actions">
                  <button
                    type="button"
                    class="wb-btn primary"
                    data-testid={`cut-approve-${cut.slotId}`}
                    disabled={busy}
                    onclick={(e) => { e.stopPropagation(); onAction({ action: 'approve_cut', slotId: cut.slotId, actor: 'human' }); }}
                  >통과(사람)</button>
                  <button
                    type="button"
                    class="wb-btn"
                    data-testid={`cut-request-revision-${cut.slotId}`}
                    disabled={busy || cut.revisionCount >= max || !hasRevisionDraft(cut.slotId)}
                    title={cut.revisionCount >= max ? '재생성 상한 3회 소진' : '결함 칩 또는 메모를 입력하세요'}
                    onclick={(e) => {
                      e.stopPropagation();
                      onAction({
                        action: 'request_revision',
                        slotId: cut.slotId,
                        defects: draftDefects(cut.slotId),
                        memo: draftMemo(cut.slotId),
                      });
                    }}
                  >수정 요청</button>
                </div>
                {#if cut.revisionCount >= max}
                  <div class="fallback-bar" data-testid={`fallback-bar-${cut.slotId}`}>
                    <span>재생성 3회 소진 · 재생성 비활성</span>
                    <button
                      type="button"
                      class="wb-btn fallback"
                      data-testid={`cut-choose-fallback-${cut.slotId}`}
                      disabled={busy}
                      onclick={(e) => { e.stopPropagation(); onAction({ action: 'choose_fallback', slotId: cut.slotId, actor: 'human' }); }}
                    >폴백 선택(사람)</button>
                  </div>
                {/if}
              {:else}
                <div class="cut-loop-note">
                  {cut.state === 'fallback' ? '승인 폴백 스틸 · 타임라인 자동 인계' : '사람 검수 통과 · 타임라인 자동 인계'}
                </div>
                {#if cut.approvedBy === 'human'}
                  <span class="approved-mark">approved by human · v{cut.version}</span>
                {/if}
              {/if}
            </article>
          {/each}
        </div>
      {/if}
    </section>

    <section class="slot-dock" aria-label="슬롯 도크" data-testid="workflow-slot-dock">
      <h4>슬롯 도크 <span>ID 1:1</span></h4>
      <div class="slot-list">
        {#each timelineSlots as slot (slot.slotId)}
          {@const hovered = hoveredSlotId === slot.slotId}
          {@const slotImg = previewImageSource(slot.previewThumbnail, slot.previewFile)}
          {@const slotVideo = previewVideoSource({ file: slot.previewFile, thumbnail: slot.previewThumbnail })}
          {@const slotPreviewable = slot.state !== 'unborn' && slot.state !== 'generating' && slot.state !== 'regenerating'}
          {@const slotPreviewState = !slotPreviewable ? 'none' : (slotImg || slotVideo ? 'shown' : previewFailed({ file: slot.previewFile, thumbnail: slot.previewThumbnail }) ? 'failed' : 'still')}
          {@const active = activeSlotId === slot.slotId}
          <button
            type="button"
            class="slot-row"
            class:hovered
            class:active
            class:hatch-row={slot.hatch}
            data-testid={`slot-dock-${slot.slotId}`}
            data-slot-id={slot.slotId}
            data-cut-id={slot.cutId}
            data-state={slot.state}
            data-hatch={slot.hatch ? 'true' : 'false'}
            data-thumbnail={slotPreviewState}
            data-hovered={hovered ? 'true' : 'false'}
            data-active={active ? 'true' : 'false'}
            onmouseenter={() => onHover(slot.slotId)}
            onmouseleave={() => onHover(null)}
            onclick={() => onSeek(slot.startFrame)}
          >
            {#if !slotPreviewable}
              <span class="slot-thumb hatch" data-testid={`slot-hatch-${slot.slotId}`} data-thumbnail="none" aria-label={`${slotDisplayLabel(slot.slotId)} 검수 전 해치 플레이스홀더`}>
                <span>{slot.state === 'unborn' ? 'HATCH' : stateLabel(slot.state)}</span>
              </span>
            {:else if slotImg}
              <img class="slot-thumb-img" data-testid={`slot-thumb-${slot.slotId}`} src={slotImg} onerror={imageFailed} alt={`${slotDisplayLabel(slot.slotId)} 프리뷰 썸네일`} />
            {:else if slotVideo}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video onerror={videoFailed} class="slot-thumb-img" data-testid={`slot-thumb-${slot.slotId}`} src={slotVideo} poster={cutThumbnailPoster(slot.slotId, slot.version, slot.previewFile)} muted playsinline preload="metadata" aria-label={`${slotDisplayLabel(slot.slotId)} 프리뷰 썸네일`}></video>
            {:else if slotPreviewState === 'failed'}
              <span class="slot-thumb failed" data-testid={`slot-thumb-${slot.slotId}`} data-thumbnail="failed" aria-label={`${slotDisplayLabel(slot.slotId)} 프리뷰 로드 실패`}>
                <span>로드 실패</span>
              </span>
            {:else}
              <span class="slot-thumb still" data-testid={`slot-thumb-${slot.slotId}`} data-thumbnail="still">
                <span>STILL</span>
              </span>
            {/if}
            <span class="slot-row-main">
              <span class="slot-row-top">
                <strong class="slot-id">{slotDisplayLabel(slot.slotId)}</strong>
                <span class="state-badge state-{slot.state}">{stateLabel(slot.state)}</span>
              </span>
              <span class="slot-row-sub">
                {slot.startFrame}–{slot.endFrame}f · v{slot.version} · {slot.state === 'review_pending' ? '검수 프리뷰 · 타임라인 해치' : slot.hatch ? '해치' : '타임라인 배치'}
              </span>
            </span>
          </button>
        {/each}
      </div>
    </section>
  </div>

  <section class="slot-timeline" aria-label="슬롯 타임라인 앵커" data-testid="workflow-slot-timeline">
    <div class="slot-timeline-head">
      <strong>타임라인 슬롯 앵커</strong>
      <span>playhead {playheadFrame}f · 통과 {counts.approved}/{counts.total} · 해치 {counts.hatch}</span>
    </div>
    <div class="slot-timeline-track">
      {#each timelineSlots as slot (slot.slotId)}
        <button
          type="button"
          class="timeline-slot"
          class:hatch={slot.hatch}
          class:passed={!slot.hatch}
          class:active={activeSlotId === slot.slotId}
          class:hovered={hoveredSlotId === slot.slotId}
          style={`flex: ${Math.max(1, slot.durationFrames)}`}
          data-testid={`timeline-slot-${slot.slotId}`}
          data-slot-id={slot.slotId}
          data-state={slot.state}
          data-hatch={slot.hatch ? 'true' : 'false'}
          data-active={activeSlotId === slot.slotId ? 'true' : 'false'}
          data-hovered={hoveredSlotId === slot.slotId ? 'true' : 'false'}
          onmouseenter={() => onHover(slot.slotId)}
          onmouseleave={() => onHover(null)}
          onclick={() => onSeek(slot.startFrame)}
        >
          <span>{slotDisplayLabel(slot.slotId)}</span>
          <em>{slot.hatch ? '해치' : stateLabel(slot.state)}</em>
        </button>
      {/each}
      {#if timelineSlots.length === 0}
        <span class="slot-timeline-empty">컷을 생성하면 여기에 슬롯이 고정됩니다.</span>
      {/if}
    </div>
  </section>

  {#if expandedCut && expandedPreview}
    {@const expPreview = expandedPreview}
    {@const expThumb = previewThumbSource(expPreview)}
    {@const expVideo = previewVideoSource(expPreview)}
    <div
      class="preview-lightbox"
      data-testid={`cut-preview-expanded-${expandedCut.slotId}`}
      role="dialog"
      aria-label={`${slotDisplayLabel(expandedCut.slotId)} 확대 프리뷰`}
    >
      <div class="preview-lightbox-head">
        <strong>{slotDisplayLabel(expandedCut.slotId)} · {stateLabel(expandedCut.state)}</strong>
        <span>{expandedCut.title}</span>
        <button
          type="button"
          class="wb-btn ghost"
          data-testid={`cut-preview-expanded-close-${expandedCut.slotId}`}
          onclick={(e) => { e.stopPropagation(); expandedSlotId = null; }}
        >닫기</button>
      </div>
      <div class="preview-lightbox-media">
        {#if !['review_pending', 'approved', 'fallback'].includes(expandedCut.state)}
          <div class="preview-hatch"><strong>{stateLabel(expandedCut.state)}</strong><small>생성 완료 후 프리뷰</small></div>
        {:else if expVideo}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video onerror={videoFailed} src={expVideo} controls autoplay muted playsinline aria-label={`${slotDisplayLabel(expandedCut.slotId)} 후보 자산`}></video>
        {:else if expThumb}
          <img onerror={imageFailed} src={expThumb} alt={`${slotDisplayLabel(expandedCut.slotId)} 확대 프리뷰`} />
        {:else}
          <div class="preview-still">STILL · {expPreview.file ?? expPreview.thumbnail ?? '프리뷰 자산 없음'}</div>
        {/if}
      </div>
      {#if (expandedCut.versions?.length ?? 0) > 1}
        <div class="preview-versions" role="group" aria-label={`${slotDisplayLabel(expandedCut.slotId)} 버전 비교`}>
          {#each expandedCut.versions as version, versionIndex (version.version)}
            <button
              type="button"
              class:selected={(selectedPreviewVersions[expandedCut.slotId] ?? expandedCut.versions.length - 1) === versionIndex}
              data-testid={`cut-preview-version-${expandedCut.slotId}-${version.version}`}
              aria-pressed={(selectedPreviewVersions[expandedCut.slotId] ?? expandedCut.versions.length - 1) === versionIndex}
              onclick={(e) => { e.stopPropagation(); selectedPreviewVersions = { ...selectedPreviewVersions, [expandedCut.slotId]: versionIndex }; }}
            >
              {#if isImageThumb(version.thumbnail)}
                <img src={mediaUrl(version.thumbnail)} onerror={imageFailed} alt={`버전 ${version.version} 썸네일`} />
              {:else}
                <span>STILL</span>
              {/if}
              <small>v{version.version}</small>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}
</section>

<style>
  .workflow-board {
    position: absolute;
    top: 82px;
    left: 0;
    right: 0;
    z-index: 60;
    max-height: min(72vh, 780px);
    display: flex;
    flex-direction: column;
    background: #0d131d;
    border-bottom: 1px solid #3b4c6b;
    box-shadow: 0 14px 34px rgba(0, 0, 0, 0.55);
    color: #e2e8f0;
    font-size: 11px;
    overflow: hidden;
  }
  .wb-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 7px 10px;
    background: #121b29;
    border-bottom: 1px solid #263247;
  }
  .wb-head strong { font-size: 12px; color: #f8fafc; }
  .wb-sub { margin-left: 8px; color: #8494aa; font-size: 10px; }
  .wb-head-actions { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .wb-gate-lock { padding: 2px 6px; border-radius: 999px; background: rgba(242, 163, 60, 0.14); border: 1px solid rgba(242, 163, 60, 0.45); color: #ffd08a; font-size: 10px; white-space: nowrap; }
  .wb-gate { color: var(--mc-accent); margin-right: 4px; white-space: nowrap; }
  .wb-btn {
    height: 25px;
    padding: 0 8px;
    border-radius: 5px;
    border: 1px solid #3d4c64;
    background: #1b2433;
    color: #dbe5f1;
    font-size: 10px;
    cursor: pointer;
    white-space: nowrap;
  }
  .wb-btn:hover:not(:disabled) { background: #263349; }
  .wb-btn.primary { border-color: #f2a33c; color: #ffd08a; background: rgba(242, 163, 60, 0.14); }
  .wb-btn.fallback { border-color: #a78bfa; color: #ddd6fe; background: rgba(167, 139, 250, 0.16); }
  .wb-btn.ghost { background: transparent; }
  .wb-btn:disabled { opacity: 0.42; cursor: not-allowed; }
  .wb-body {
    flex: 1 1 auto;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: 8px;
    padding: 6px 8px;
    overflow: hidden;
  }
  .cut-board, .slot-dock {
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: #101724;
    border: 1px solid #243047;
    border-radius: 8px;
    padding: 5px;
    overflow: hidden;
  }
  .cut-board h4, .slot-dock h4 {
    margin: 0 0 4px;
    font-size: 11px;
    color: #cbd5e1;
    display: flex;
    justify-content: space-between;
  }
  .cut-board h4 span, .slot-dock h4 span { color: #7f8ea3; font-weight: 400; }
  .wb-empty {
    padding: 18px 12px;
    color: #8b9bb1;
    border: 1px dashed #33425a;
    border-radius: 6px;
    text-align: center;
  }
  .cut-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    gap: 5px;
    overflow: auto;
    padding: 1px;
  }
  .cut-card {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 5px;
    border-radius: 7px;
    border: 1px solid #2a3950;
    background: #141e2e;
    cursor: pointer;
    transition: border-color 0.12s, background 0.12s;
  }
  .cut-card:hover, .cut-card.hovered { border-color: #7dd3fc; background: #17253a; }
  .cut-card.active { box-shadow: inset 0 0 0 1px #f2a33c; }
  .cut-card.passed { border-color: rgba(87, 201, 138, 0.4); }
  .cut-card-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; }
  .cut-preview, .cut-preview-expanded {
    position: relative;
    display: flex;
    width: 100%;
    aspect-ratio: 16 / 9;
    min-height: 0;
    padding: 0;
    overflow: hidden;
    align-items: center;
    justify-content: center;
    border: 1px solid #35445c;
    border-radius: 5px;
    background: #101827;
    color: #dbe5f1;
  }
  .cut-preview { cursor: zoom-in; max-height: 102px; }
  .cut-preview img, .cut-preview video, .cut-preview-expanded img, .cut-preview-expanded video { width: 100%; height: 100%; object-fit: contain; }
  .preview-video-thumb { display: block; background: #101827; }
  .cut-preview-expanded { cursor: default; }
  .preview-lightbox {
    position: fixed;
    top: 96px;
    right: 24px;
    width: min(720px, 48vw);
    z-index: 120;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: 10px;
    border: 1px solid #7dd3fc;
    background: #0d131d;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.72);
  }
  .preview-lightbox-head { display: flex; align-items: center; gap: 8px; font-size: 11px; color: #e2e8f0; }
  .preview-lightbox-head span { color: #8fa3bd; flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .preview-lightbox-media {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    border-radius: 6px;
    border: 1px solid #35445c;
    overflow: hidden;
    background: #000;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .preview-lightbox-media img, .preview-lightbox-media video { width: 100%; height: 100%; object-fit: contain; }
  .preview-lightbox .preview-versions { position: static; align-self: flex-end; }
  .preview-still { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; padding: 8px; box-sizing: border-box; color: #c6b4e5; background: linear-gradient(135deg, #4c3b63, #2f3b58); font-size: 10px; text-align: center; overflow-wrap: anywhere; }
  .preview-hatch { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; flex-direction: column; gap: 4px; background-color: #1a2232; background-image: repeating-linear-gradient(135deg, #33415a 0 7px, #1c2638 7px 14px); }
  .preview-hatch small { font-size: 9px; color: #aab8ca; }
  .preview-failed { display: flex; width: 100%; height: 100%; align-items: center; justify-content: center; flex-direction: column; gap: 2px; padding: 4px; box-sizing: border-box; background: #2a1717; color: #fca5a5; font-size: 10px; text-align: center; }
  .preview-failed small { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 8px; color: #fecaca; }
  .preview-versions { position: absolute; right: 4px; bottom: 4px; z-index: 1; display: flex; gap: 3px; }
  .preview-versions button { width: 54px; display: flex; flex-direction: column; gap: 1px; border: 1px solid #53657f; border-radius: 4px; padding: 2px; color: #dbe5f1; background: #111a28; cursor: pointer; font-size: 9px; }
  .preview-versions img { width: 48px; height: 27px; object-fit: cover; border-radius: 2px; }
  .preview-versions small { font-size: 8px; }
  .preview-versions button.selected { border-color: #f2a33c; color: #ffd08a; box-shadow: 0 0 0 1px #f2a33c; }
  .slot-id { font-weight: 800; color: #f8fafc; letter-spacing: 0.03em; }
  .state-badge {
    padding: 1px 5px;
    border-radius: 999px;
    font-size: 9px;
    border: 1px solid #3a4a63;
    color: #aab8ca;
    background: #182334;
    white-space: nowrap;
  }
  .state-badge.state-approved, .state-badge.state-fallback { color: #7ddba6; border-color: rgba(87, 201, 138, 0.45); background: rgba(87, 201, 138, 0.1); }
  .state-badge.state-review_pending { color: #ffd08a; border-color: rgba(242, 163, 60, 0.45); background: rgba(242, 163, 60, 0.1); }
  .state-badge.state-generating, .state-badge.state-regenerating { color: var(--mc-accent); border-color: rgba(96, 165, 250, 0.45); background: rgba(96, 165, 250, 0.1); }
  .cut-title { font-size: 11px; color: #dbe5f1; }
  .cut-meta { display: flex; flex-wrap: wrap; gap: 3px 6px; color: #8090a6; font-size: 9px; }
  .cut-loop-note { color: #8fa3bd; font-size: 9px; }
  .approved-mark { color: #7ddba6; font-size: 9px; }
  .cut-actions { display: flex; gap: 4px; flex-wrap: wrap; }
  .defect-chips { display: flex; flex-wrap: wrap; gap: 3px; }
  .defect-chip {
    padding: 0 3px;
    border-radius: 4px;
    border: 1px solid #35445c;
    background: #101826;
    color: #93a4bb;
    font-size: 8px;
    line-height: 1.2;
    cursor: pointer;
  }
  .defect-chip.selected { border-color: #f2a33c; color: #ffd08a; background: rgba(242, 163, 60, 0.16); }
  .revision-memo {
    width: 100%;
    box-sizing: border-box;
    background: #0b111b;
    border: 1px solid #2e3b52;
    border-radius: 4px;
    color: #e2e8f0;
    font-size: 10px;
    padding: 2px 4px;
  }
  .fallback-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 4px 5px;
    border-radius: 5px;
    border: 1px solid rgba(167, 139, 250, 0.45);
    background: rgba(167, 139, 250, 0.1);
    color: #ddd6fe;
    font-size: 9px;
  }
  .slot-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    overflow: auto;
    padding: 1px;
  }
  .slot-row {
    display: flex;
    align-items: center;
    gap: 7px;
    width: 100%;
    padding: 5px;
    border-radius: 7px;
    border: 1px solid #28374d;
    background: #141e2e;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .slot-row:hover, .slot-row.hovered { border-color: #7dd3fc; background: #17253a; }
  .slot-row.active { box-shadow: inset 0 0 0 1px #f2a33c; }
  .slot-thumb {
    flex: 0 0 64px;
    width: 64px;
    height: 36px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    font-size: 8px;
    letter-spacing: 0.08em;
    color: rgba(255, 255, 255, 0.72);
  }
  .slot-thumb.hatch {
    background-color: #1a2232;
    background-image: repeating-linear-gradient(135deg, #33415a 0 5px, #1c2638 5px 10px);
    border: 1px solid #44546f;
  }
  .slot-thumb.still {
    background: linear-gradient(135deg, #4c3b63, #2f3b58);
    border: 1px solid #6b5a8a;
  }
  .slot-thumb.failed {
    background: #2a1717;
    border: 1px solid #7f1d1d;
    color: #fca5a5;
  }
  .slot-thumb-img {
    flex: 0 0 64px;
    display: block;
    width: 64px;
    height: 36px;
    border-radius: 4px;
    object-fit: cover;
    border: 1px solid #3d506b;
  }
  .slot-row-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .slot-row-top { display: flex; align-items: center; gap: 5px; }
  .slot-row-sub { color: #8090a6; font-size: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .slot-timeline {
    flex: 0 0 auto;
    padding: 6px 10px 8px;
    border-top: 1px solid #263247;
    background: #0b111a;
  }
  .slot-timeline-head { display: flex; justify-content: space-between; color: #9fb0c7; font-size: 10px; margin-bottom: 5px; }
  .slot-timeline-track { display: flex; gap: 3px; min-height: 30px; align-items: stretch; }
  .timeline-slot {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 1px;
    min-width: 54px;
    padding: 3px 6px;
    border-radius: 5px;
    border: 1px solid #2f405a;
    background: #172438;
    color: #dbe5f1;
    cursor: pointer;
    overflow: hidden;
  }
  .timeline-slot.hatch {
    background-color: #1a2232;
    background-image: repeating-linear-gradient(135deg, #33415a 0 5px, #1c2638 5px 10px);
    border-color: #44546f;
    color: #c4b5fd;
  }
  .timeline-slot.passed { border-color: rgba(87, 201, 138, 0.45); }
  .timeline-slot:hover, .timeline-slot.hovered { border-color: #7dd3fc; }
  .timeline-slot.active { box-shadow: inset 0 0 0 1px #f2a33c; }
  .timeline-slot span { font-weight: 700; font-size: 10px; }
  .timeline-slot em { font-style: normal; font-size: 8px; opacity: 0.85; }
  .slot-timeline-empty { color: #6f7f95; font-size: 10px; padding: 6px; }
  @media (max-width: 900px) {
    .wb-body { grid-template-columns: 1fr; }
    .slot-dock { max-height: 180px; }
  }
</style>
