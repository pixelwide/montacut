<script lang="ts">
  import {
    MOODS,
    MARKER_LEGEND,
    WEDDING_OUTPUT,
    SNAP_TOLERANCE_FRAMES,
    markerCounts,
  } from '../../modules/montacut-wedding.mjs';

  interface Props {
    wedding: any;
    workflow: any;
    busy: boolean;
    onAction: (action: Record<string, unknown>) => void;
    onClose: () => void;
  }

  let { wedding, workflow, busy, onAction, onClose }: Props = $props();

  let selectedSlotId = $state<string>('S02');
  let snapTarget = $state<number>(75);

  const totalFrames = WEDDING_OUTPUT.totalFrames;
  const leaderBefore = WEDDING_OUTPUT.leaderBeforeFrames;
  const fps = WEDDING_OUTPUT.fps;
  const slots = $derived<any[]>(wedding.slots ?? []);
  const markers = $derived<any[]>(wedding.beatMarkers ?? []);
  const counts = $derived(markerCounts(wedding));
  const workflowSlots = $derived<any[]>(workflow?.cuts ?? []);
  const gateSummary = $derived(
    `통과 ${workflow?.cuts?.filter((c: any) => c.state === 'approved' || c.state === 'fallback').length ?? 0}/${slots.length} · 마감 ${workflow?.finalize?.done ? '확정' : '대기'} · 납품 ${workflow?.deliver?.done ? '완료' : '대기'}`
  );
  const selectedSlot = $derived<any>(slots.find((s) => s.slotId === selectedSlotId) ?? slots[0] ?? null);
  const snapResult = $derived<any>(wedding.lastSnap ?? selectedSlot?.snap ?? null);
  const fineTuneKeys = $derived<string[]>(['warmth', 'contrast', 'grain', 'transitionSoftness']);
  const fineTuneLabels: Record<string, string> = {
    warmth: '온기',
    contrast: '대비',
    grain: '그레인',
    transitionSoftness: '전환 부드러움',
  };

  function pct(frame: number) {
    return Math.max(0, Math.min(100, (frame / totalFrames) * 100));
  }
  function widthPct(start: number, end: number) {
    return Math.max(0.4, pct(end) - pct(start));
  }
  function wfState(slotId: string) {
    const cut = workflowSlots.find((c) => c.slotId === slotId);
    return cut?.state ?? 'unborn';
  }
  function wfApproved(slotId: string) {
    const cut = workflowSlots.find((c) => c.slotId === slotId);
    return cut?.state === 'approved' || cut?.state === 'fallback';
  }
  function selectSlot(slot: any) {
    selectedSlotId = slot.slotId;
    snapTarget = slot.startFrame + Math.round(slot.durationFrames / 2);
  }
  function runSnap() {
    if (!selectedSlot) return;
    onAction({
      action: 'snap_cut',
      slotId: selectedSlot.slotId,
      targetFrame: Number(snapTarget),
      tolerance: SNAP_TOLERANCE_FRAMES,
    });
  }
  function nudge(delta: number) {
    snapTarget = Math.max(0, Math.min(totalFrames, Number(snapTarget) + delta));
    runSnap();
  }
</script>

<section
  class="wedding-board"
  aria-label="웨딩 M1 레시피"
  data-testid="wedding-board"
  data-mood={wedding.moodId}
  data-project={wedding.projectId ?? ''}
>
  <header class="wd-head">
    <div class="wd-title">
      <strong>웨딩 M1 레시피 · 무드 룩북</strong>
      <span class="wd-sub">141s = 135s 본편 + 블랙리더 3s×2 · 1920×1080/24fps · 4막 26슬롯 · 비트 3색 마커</span>
    </div>
    <div class="wd-head-actions">
      <span class="wd-gate" data-testid="wedding-gate-summary">{gateSummary}</span>
      <button
        type="button"
        class="wd-btn primary"
        data-testid="wedding-create-btn"
        disabled={busy}
        onclick={() => onAction({ action: 'create_project' })}
      >합성 웨딩 생성</button>
      <button
        type="button"
        class="wd-btn"
        data-testid="wedding-beats-btn"
        disabled={busy || slots.length === 0}
        onclick={() => onAction({ action: 'analyze_beats' })}
      >비트 마커 생성</button>
      <button type="button" class="wd-btn ghost" data-testid="wedding-board-close" onclick={onClose}>닫기</button>
    </div>
  </header>

  <div class="wd-body">
    <section class="wd-lookbook" aria-label="무드 룩북 2x2">
      <div class="wd-section-head">
        <h4>무드 룩북 <span>2×2 카드 선택 (드롭다운 없음)</span></h4>
        <span class="spec-lock-badge" data-testid="wedding-spec-lock-badge">
          {wedding.specLock?.badge ?? '규격 80% 잠금 · 미세조정 20%'}
        </span>
      </div>
      <div class="mood-grid" data-testid="wedding-mood-grid">
        {#each MOODS as mood (mood.id)}
          {@const selected = wedding.moodId === mood.id}
          <button
            type="button"
            class="mood-card"
            class:selected
            data-testid={`wedding-mood-${mood.id}`}
            data-mood-id={mood.id}
            data-selected={selected ? 'true' : 'false'}
            data-implemented={mood.implemented ? 'true' : 'false'}
            disabled={busy}
            onclick={() => onAction({ action: 'select_mood', moodId: mood.id })}
          >
            <span class="mood-top">
              <strong>{mood.id}</strong>
              <span class="mood-name">{mood.name}</span>
              <span class="mood-status" class:full={mood.implemented}>{mood.statusLabel}</span>
            </span>
            <span class="mood-meta">
              <span class="mood-sec">{mood.avgCutSeconds.toFixed(1)}초</span>
              <span>{mood.nameEn}</span>
              <span>평균 컷 · 24fps</span>
            </span>
            <span class="mood-desc">{mood.description}</span>
            <span class="mood-palette" aria-hidden="true">
              {#each mood.palette as color}
                <i style={`background:${color}`}></i>
              {/each}
            </span>
            {#if selected}
              <span class="mood-lock" data-testid={`wedding-mood-lock-${mood.id}`}>규격 80% 잠금 · 미세조정 20%</span>
            {/if}
          </button>
        {/each}
      </div>
      <div class="fine-tune" data-testid="wedding-fine-tune">
        <span class="fine-tune-label">미세조정 20% 허용</span>
        {#each fineTuneKeys as key}
          <label class="fine-tune-item">
            <span>{fineTuneLabels[key]}</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={wedding.fineTune?.[key] ?? 0.5}
              data-testid={`wedding-fine-tune-${key}`}
              onchange={(e) => onAction({ action: 'fine_tune', patch: { [key]: Number(e.currentTarget.value) } })}
            />
            <em>{Number(wedding.fineTune?.[key] ?? 0.5).toFixed(2)}</em>
          </label>
        {/each}
        <span class="spec-locked-fields">잠금 규격 · 평균 {wedding.specLock?.lockedSpec?.avgCutSeconds ?? 5.2}초 · {wedding.specLock?.lockedSpec?.slotCount ?? 26}슬롯 · {wedding.specLock?.lockedSpec?.colorProfile ?? 'editorial-classic'}</span>
      </div>
    </section>

    <section class="wd-skeleton" aria-label="M1 타임라인 스켈레톤" data-testid="wedding-skeleton">
      <div class="wd-section-head">
        <h4>M1 타임라인 스켈레톤 <span>본편 135s + 블랙리더 3s×2 = 141s · 3384f @ 24fps</span></h4>
        <div class="marker-legend" data-testid="wedding-marker-legend">
          {#each MARKER_LEGEND as m (m.type)}
            <span class="legend-item" data-marker-type={m.type}>
              <i style={`background:${m.color}`}></i>{m.label} {counts[m.type] ?? 0}
            </span>
          {/each}
        </div>
      </div>

      <div class="skeleton-stats">
        <span>1920×1080</span>
        <span>24fps</span>
        <span>4막 26슬롯</span>
        <span>사진/영상 24 + 카드 2</span>
        <span>오프닝 4 · 서사 10 · 클라이맥스 8 · 엔딩 4</span>
        <span>예비 폴백 풀 {wedding.fallbackPool?.length ?? 0}장</span>
        <span>구조 전환 S05·S11·S15·S20·S24</span>
      </div>

      <div class="timeline-ruler" aria-hidden="true">
        {#each [0, 3, 30, 60, 90, 120, 135, 138, 141] as sec}
          <span style={`left:${pct(sec * fps)}%`}>{sec}s</span>
        {/each}
      </div>

      <div class="timeline-track" data-testid="wedding-timeline-track">
        <div class="leader-block before" data-testid="wedding-leader-before" style={`left:${pct(0)}%;width:${widthPct(0, leaderBefore)}%`}>BLACK 3s</div>
        <div class="leader-block after" data-testid="wedding-leader-after" style={`left:${pct(totalFrames - leaderBefore)}%;width:${widthPct(totalFrames - leaderBefore, totalFrames)}%`}>BLACK 3s</div>
        {#each wedding.skeleton?.acts ?? [] as act (act.id)}
          <div
            class="act-band act-{act.id}"
            data-testid={`wedding-act-${act.id}`}
            style={`left:${pct(act.startFrame)}%;width:${widthPct(act.startFrame, act.endFrame)}%`}
          >
            <span>{act.label} {act.slotCount}</span>
          </div>
        {/each}
        {#each slots as slot (slot.slotId)}
          {@const selected = selectedSlotId === slot.slotId}
          {@const approved = wfApproved(slot.slotId)}
          <button
            type="button"
            class="slot-block"
            class:card={slot.kind === 'card'}
            class:structural={slot.structuralTransition}
            class:selected
            class:approved
            style={`left:${pct(slot.startFrame)}%;width:${widthPct(slot.startFrame, slot.endFrame)}%`}
            data-testid={`wedding-slot-${slot.slotId}`}
            data-slot-id={slot.slotId}
            data-kind={slot.kind}
            data-act={slot.act}
            data-structural={slot.structuralTransition ? 'true' : 'false'}
            data-state={wfState(slot.slotId)}
            data-approved={approved ? 'true' : 'false'}
            data-assigned={slot.assigned ? 'true' : 'false'}
            title={`${slot.slotId} ${slot.actLabel} ${slot.kind} ${slot.startFrame}–${slot.endFrame}f`}
            onclick={() => selectSlot(slot)}
          >
            <strong>{slot.slotId}</strong>
            <em>{slot.kind === 'card' ? 'CARD' : slot.kind === 'video' ? 'VID' : 'PHO'}</em>
          </button>
        {/each}
        <div class="marker-layer" aria-hidden="true">
          {#each markers as m (m.id)}
            <span
              class="marker-line marker-{m.type}"
              data-testid={`wedding-marker-${m.id}`}
              data-marker-type={m.type}
              data-frame={m.frame}
              style={`left:${pct(m.frame)}%;background:${m.color}`}
              title={`${m.label} @ ${m.frame}f`}
            ></span>
          {/each}
        </div>
      </div>

      <div class="snap-bar" data-testid="wedding-snap-bar">
        <span class="snap-slot">선택 슬롯 <strong>{selectedSlot?.slotId ?? '-'}</strong> · {selectedSlot?.actLabel ?? '-'} · {selectedSlot?.kind ?? '-'} · {selectedSlot?.startFrame ?? 0}–{selectedSlot?.endFrame ?? 0}f</span>
        <label class="snap-input">
          컷점 프레임
          <input
            type="number"
            min="0"
            max={totalFrames}
            value={snapTarget}
            data-testid="wedding-snap-target"
            oninput={(e) => (snapTarget = Number(e.currentTarget.value))}
          />
        </label>
        <button type="button" class="wd-btn" data-testid="wedding-snap-minus" disabled={busy} onclick={() => nudge(-6)}>−6f</button>
        <button type="button" class="wd-btn" data-testid="wedding-snap-plus" disabled={busy} onclick={() => nudge(6)}>+6f</button>
        <button type="button" class="wd-btn primary" data-testid="wedding-snap-apply" disabled={busy} onclick={runSnap}>±4f 자석 스냅</button>
        <span
          class="snap-result"
          class:over={snapResult?.overTolerance}
          data-testid="wedding-snap-error"
          data-over={snapResult?.overTolerance ? 'true' : 'false'}
          data-error-frames={snapResult?.errorFrames ?? ''}
        >
          {snapResult ? snapResult.display : '컷점을 선택하고 스냅을 실행하세요'}
        </span>
      </div>

      <div class="wd-details">
        <div class="card-slots" data-testid="wedding-card-slots">
          {#each slots.filter((s) => s.kind === 'card') as slot (slot.slotId)}
            <div class="card-chip" data-testid={`wedding-card-${slot.slotId}`}>
              <strong>{slot.slotId} {slot.card?.label}</strong>
              <span>타이포 자리 · {slot.card?.title} / {slot.card?.subtitle}</span>
              <em>{slot.card?.typography?.font} {slot.card?.typography?.sizePx}px</em>
            </div>
          {/each}
        </div>
        <div class="fallback-pool" data-testid="wedding-fallback-pool">
          <strong>예비 폴백 풀 {wedding.fallbackPool?.length ?? 0}장</strong>
          <div class="pool-list">
            {#each wedding.fallbackPool ?? [] as item (item.id)}
              <span class="pool-item" data-testid={`wedding-fallback-${item.id}`} title={item.file}>
                {#if item.thumbnail}
                  <img src={item.thumbnail} alt={item.label} />
                {/if}
                <em>{item.id}</em>
              </span>
            {/each}
          </div>
        </div>
      </div>
    </section>
  </div>
</section>

<style>
  .wedding-board {
    position: absolute;
    top: 82px;
    left: 0;
    right: 0;
    z-index: 65;
    max-height: min(80vh, 760px);
    display: flex;
    flex-direction: column;
    background: #0d131d;
    border-bottom: 1px solid #3b4c6b;
    box-shadow: 0 14px 34px rgba(0, 0, 0, 0.55);
    color: #e2e8f0;
    font-size: 11px;
    overflow: auto;
  }
  .wd-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 7px 10px;
    background: #121b29;
    border-bottom: 1px solid #263247;
  }
  .wd-title strong { font-size: 12px; color: #f8fafc; }
  .wd-sub { margin-left: 8px; color: #8494aa; font-size: 10px; }
  .wd-head-actions { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .wd-gate { color: var(--mc-accent); margin-right: 4px; white-space: nowrap; }
  .wd-btn {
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
  .wd-btn:hover:not(:disabled) { background: #263349; }
  .wd-btn.primary { border-color: #f2a33c; color: #ffd08a; background: rgba(242, 163, 60, 0.14); }
  .wd-btn.ghost { background: transparent; }
  .wd-btn:disabled { opacity: 0.42; cursor: not-allowed; }
  .wd-body { padding: 8px 10px 10px; display: flex; flex-direction: column; gap: 8px; }
  .wd-lookbook, .wd-skeleton {
    background: #101724;
    border: 1px solid #243047;
    border-radius: 8px;
    padding: 7px;
  }
  .wd-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .wd-section-head h4 { margin: 0; font-size: 11px; color: #cbd5e1; }
  .wd-section-head h4 span { color: #7f8ea3; font-weight: 400; margin-left: 6px; }
  .spec-lock-badge {
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(242, 163, 60, 0.6);
    background: rgba(242, 163, 60, 0.14);
    color: #ffd08a;
    font-size: 10px;
    font-weight: 700;
    white-space: nowrap;
  }
  .mood-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .mood-card {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 3px;
    padding: 6px 8px;
    border-radius: 7px;
    border: 1px solid #2a3950;
    background: #141e2e;
    color: inherit;
    text-align: left;
    cursor: pointer;
    position: relative;
  }
  .mood-card:hover:not(:disabled) { border-color: #7dd3fc; background: #17253a; }
  .mood-card.selected {
    border-color: #f2a33c;
    background: rgba(242, 163, 60, 0.1);
    box-shadow: inset 0 0 0 1px rgba(242, 163, 60, 0.55);
  }
  .mood-card:disabled { opacity: 0.6; cursor: wait; }
  .mood-top { display: flex; align-items: center; gap: 6px; }
  .mood-top strong { color: #f8fafc; font-size: 12px; }
  .mood-name { color: #dbe5f1; font-weight: 600; }
  .mood-status {
    margin-left: auto;
    padding: 1px 5px;
    border-radius: 999px;
    border: 1px solid #3a4a63;
    color: #9aa8bb;
    font-size: 9px;
    white-space: nowrap;
  }
  .mood-status.full { border-color: rgba(87, 201, 138, 0.55); color: #7ddba6; background: rgba(87, 201, 138, 0.1); }
  .mood-meta { display: flex; align-items: center; gap: 6px; color: #8fa3bd; font-size: 9px; flex-wrap: wrap; }
  .mood-sec { color: #ffd08a; font-weight: 800; font-size: 12px; }
  .mood-desc { color: #9fb0c7; font-size: 9px; }
  .mood-palette { display: flex; gap: 3px; }
  .mood-palette i { width: 18px; height: 5px; border-radius: 2px; display: inline-block; }
  .mood-lock { color: #ffd08a; font-size: 9px; font-weight: 700; }
  .fine-tune {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid #243047;
  }
  .fine-tune-label { color: #ffd08a; font-weight: 700; }
  .fine-tune-item { display: inline-flex; align-items: center; gap: 4px; color: #9fb0c7; font-size: 9px; }
  .fine-tune-item input { width: 70px; accent-color: #f2a33c; }
  .fine-tune-item em { color: #dbe5f1; font-style: normal; }
  .spec-locked-fields { color: #7f8ea3; font-size: 9px; margin-left: auto; }
  .marker-legend { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .legend-item { display: inline-flex; align-items: center; gap: 4px; color: #9fb0c7; font-size: 9px; }
  .legend-item i { width: 9px; height: 9px; border-radius: 2px; display: inline-block; }
  .skeleton-stats { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
  .skeleton-stats span {
    padding: 1px 5px;
    border-radius: 4px;
    background: #172030;
    border: 1px solid #2e3b52;
    color: #9aa8bb;
    font-size: 9px;
  }
  .timeline-ruler { position: relative; height: 12px; margin: 0 0 2px; color: #6f7f95; font-size: 8px; }
  .timeline-ruler span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .timeline-track {
    position: relative;
    height: 96px;
    border-radius: 6px;
    border: 1px solid #2a3950;
    background: #0b111a;
    overflow: hidden;
  }
  .leader-block {
    position: absolute;
    top: 0;
    bottom: 0;
    background: repeating-linear-gradient(135deg, #151515 0 6px, #0b0b0b 6px 12px);
    color: #6f7f95;
    font-size: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 2;
    border-right: 1px solid #2b384e;
  }
  .leader-block.after { border-left: 1px solid #2b384e; border-right: none; }
  .act-band {
    position: absolute;
    top: 0;
    height: 18px;
    background: rgba(96, 165, 250, 0.12);
    border-bottom: 1px solid #2b384e;
    color: #8fa3bd;
    font-size: 8px;
    padding-left: 3px;
    box-sizing: border-box;
    overflow: hidden;
    white-space: nowrap;
  }
  .act-band.act-narrative { background: rgba(125, 211, 252, 0.1); }
  .act-band.act-climax { background: rgba(242, 163, 60, 0.14); }
  .act-band.act-ending { background: rgba(167, 139, 250, 0.14); }
  .slot-block {
    position: absolute;
    top: 22px;
    height: 52px;
    padding: 2px 3px;
    box-sizing: border-box;
    border-radius: 4px;
    border: 1px solid #2f405a;
    background: #172438;
    color: #dbe5f1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 1px;
    cursor: pointer;
    overflow: hidden;
    z-index: 3;
  }
  .slot-block:hover { border-color: #7dd3fc; }
  .slot-block.selected { box-shadow: inset 0 0 0 1px #f2a33c; border-color: #f2a33c; }
  .slot-block.card { background: linear-gradient(180deg, #3a2d4d, #261f35); border-color: #6b5a8a; }
  .slot-block.structural { border-color: #a78bfa; }
  .slot-block.approved { background: #17382b; border-color: rgba(87, 201, 138, 0.6); }
  .slot-block strong { font-size: 9px; }
  .slot-block em { font-style: normal; font-size: 7px; opacity: 0.8; }
  .marker-layer { position: absolute; inset: 18px 0 0 0; pointer-events: none; z-index: 4; }
  .marker-line { position: absolute; top: 0; bottom: 0; width: 1px; opacity: 0.85; }
  .marker-line.marker-structural { width: 2px; opacity: 1; }
  .marker-line.marker-subtitle { top: 50%; opacity: 0.65; }
  .snap-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 6px;
    padding: 5px 6px;
    border-radius: 6px;
    background: #0b111a;
    border: 1px solid #243047;
  }
  .snap-slot { color: #9fb0c7; font-size: 9px; }
  .snap-slot strong { color: #f8fafc; }
  .snap-input { display: inline-flex; align-items: center; gap: 4px; color: #9fb0c7; font-size: 9px; }
  .snap-input input {
    width: 70px;
    background: #0f1724;
    border: 1px solid #2e3b52;
    border-radius: 4px;
    color: #e2e8f0;
    font-size: 10px;
    padding: 2px 4px;
  }
  .snap-result { color: #7ddba6; font-size: 10px; font-weight: 700; margin-left: auto; }
  .snap-result.over { color: #fca5a5; }
  .wd-details { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
  .card-slots { display: flex; gap: 6px; flex: 1 1 320px; flex-wrap: wrap; }
  .card-chip {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 4px 6px;
    border-radius: 6px;
    border: 1px solid #4a3d63;
    background: rgba(167, 139, 250, 0.08);
    font-size: 9px;
    color: #c4b5fd;
  }
  .card-chip span { color: #dbe5f1; }
  .card-chip em { font-style: normal; color: #8fa3bd; }
  .fallback-pool { display: flex; align-items: center; gap: 6px; flex: 0 1 auto; }
  .fallback-pool > strong { color: #9fb0c7; font-size: 9px; white-space: nowrap; }
  .pool-list { display: flex; gap: 3px; }
  .pool-item { display: inline-flex; flex-direction: column; align-items: center; gap: 1px; font-size: 7px; color: #8fa3bd; }
  .pool-item img { width: 32px; height: 18px; object-fit: cover; border-radius: 3px; border: 1px solid #3d506b; }
  .pool-item em { font-style: normal; }
  @media (max-width: 900px) {
    .mood-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
</style>
