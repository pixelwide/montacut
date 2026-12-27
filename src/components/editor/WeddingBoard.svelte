<script lang="ts">
  import {
    MOODS,
    MARKER_LEGEND,
    WEDDING_OUTPUT,
    SNAP_TOLERANCE_FRAMES,
    markerCounts,
    CALLIGRAPHY_FONTS,
    accordionFonts,
    buildWeddingGradePlan,
    normalizeGrading,
    normalizeTypography,
    WEDDING_SUBTITLE_STYLE,
    previewSubtitle,
    subtitleCounter,
    W4_OUTPUT_PRESET,
    normalizeW4State,
    buildOutputPrecheck,
    verifyOutputReport,
  } from '../../modules/montacut-wedding.mjs';

  interface Props {
    wedding: any;
    workflow: any;
    busy: boolean;
    stage?: string;
    timelineSubtitleCount?: number | null;
    gradeMonitorMatches?: boolean;
    safeZone15On?: boolean;
    onAction: (action: Record<string, unknown>) => void;
    onClose: () => void;
    selectedClipId?: string | null;
    gradeTargetNotice?: string | null;
    selectedSubtitleId?: string | null;
    onApplyGrade?: (clipId: string, layers: any[]) => void | Promise<void>;
    onSubtitleEditing?: (editing: boolean) => void;
  }

  let {
    wedding,
    workflow,
    busy,
    stage = 'edit',
    timelineSubtitleCount = null,
    gradeMonitorMatches = true,
    safeZone15On = false,
    onAction,
    onClose,
    selectedClipId = null,
    gradeTargetNotice = null,
    selectedSubtitleId = null,
    onApplyGrade = undefined,
    onSubtitleEditing = undefined,
  }: Props = $props();

  let selectedSlotId = $state<string>('S02');
  let snapTarget = $state<number>(75);
  let subtitleDraft = $state('');
  let subtitleEditingLocal = $state(false);

  const grading = $derived<any>(normalizeGrading(wedding.grading));
  const typography = $derived<any>(normalizeTypography(wedding.typography, wedding.moodId));
  const gradePlan = $derived<any>(buildWeddingGradePlan(grading));
  const burnInSubtitleCount = $derived<number>(
    typeof timelineSubtitleCount === 'number' && Number.isFinite(timelineSubtitleCount)
      ? Math.max(0, Math.round(timelineSubtitleCount))
      : typography.subtitles.length,
  );
  const counter = $derived<any>(subtitleCounter(burnInSubtitleCount));
  const previewSub = $derived<any>(previewSubtitle(typography.subtitles, selectedSubtitleId));
  const w4 = $derived<any>(normalizeW4State(wedding.w4));
  const precheck = $derived<any>(buildOutputPrecheck({ ...wedding, w4 }, workflow, { subtitleCount: burnInSubtitleCount }));
  const loudnessReport = $derived<any>(w4.loudness);
  const outputReport = $derived<any>(w4.report);
  const outputReportCheck = $derived<any>(outputReport ? verifyOutputReport(outputReport) : null);
  const pinnedFonts = $derived<string[]>(typography.pair);
  const foldedFonts = $derived<string[]>(accordionFonts(wedding.moodId));
  const guideVisible = $derived<boolean>(safeZone15On || subtitleEditingLocal || Boolean(typography.safeZone?.visible) || Boolean(typography.subtitleEditing));
  const gradeMatchShown = $derived<boolean>(Boolean(gradePlan.match) && gradeMonitorMatches !== false);

  function setLutMode(mode: 'color' | 'bw') {
    onAction({ action: 'set_look_lut', mode });
  }
  function onMixChange(e: Event) {
    const value = Number((e.currentTarget as HTMLInputElement).value) / 100;
    onAction({ action: 'set_look_lut', mix: value, mode: grading.lookLut.mode });
  }
  function setSkinEnabled(e: Event) {
    onAction({ action: 'set_skin_guard', enabled: (e.currentTarget as HTMLInputElement).checked });
  }
  function setSkinLevel(level: 'standard' | 'strong') {
    onAction({ action: 'set_skin_guard', level });
  }
  function setTexture(kind: 'grain' | 'vignette', preset: 'off' | 'subtle' | 'editorial') {
    onAction({ action: 'set_film_texture', [kind]: preset });
  }
  function setSubtitleEditing(on: boolean) {
    subtitleEditingLocal = on;
    onSubtitleEditing?.(on);
    onAction({ action: 'set_subtitle_editing', editing: on });
  }
  function submitSubtitle() {
    const text = subtitleDraft.trim();
    if (!text) return;
    onAction({ action: 'add_subtitle', text, slotId: selectedSlotId });
    subtitleDraft = '';
  }
  async function applyGradeToClip() {
    if (!selectedClipId || !onApplyGrade) return;
    await onApplyGrade(selectedClipId, gradePlan.layers);
  }
  function slotFrame(slotId: string | null | undefined) {
    if (!slotId) return 72;
    const slot = slots.find((s) => s.slotId === slotId);
    return slot ? slot.startFrame + Math.round(slot.durationFrames * 0.25) : 72;
  }

  const totalFrames = WEDDING_OUTPUT.totalFrames;
  const leaderBefore = WEDDING_OUTPUT.leaderBeforeFrames;
  const fps = WEDDING_OUTPUT.fps;
  const slots = $derived<any[]>(wedding.slots ?? []);
  const markers = $derived<any[]>(wedding.beatMarkers ?? []);
  const counts = $derived(markerCounts(wedding));
  const workflowSlots = $derived<any[]>(workflow?.cuts ?? []);
  const gateSummary = $derived(
    `통과 ${workflow?.cuts?.filter((c: any) => c.state === 'approved' || c.state === 'fallback').length ?? 0}/${slots.length} · 마감 ${precheck.ok && workflow?.finalize?.done ? '확정' : '대기'} · 납품 ${precheck.ok && workflow?.deliver?.done ? '완료' : '대기'}`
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
  function runLoudness() {
    onAction({ action: 'measure_loudness' });
  }
  function runOutput() {
    if (!precheck.ok) return;
    onAction({ action: 'run_output' });
  }
  function refreshOutputReport() {
    onAction({ action: 'get_output_report' });
  }
</script>

<section
  class="wedding-board"
  aria-label="웨딩 M1 레시피"
  data-testid="wedding-board"
  data-mood={wedding.moodId}
  data-project={wedding.projectId ?? ''}
  data-stage={stage}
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
      >웨딩 프로젝트 생성</button>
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
    {#if stage === 'brief'}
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
    {/if}

    {#if stage === 'edit'}
    <section class="wd-w3" data-testid="wedding-w3" data-mood={wedding.moodId}>
      <div class="w3-grid">
        <section class="w3-card w3-grade" data-testid="wedding-grade-block" data-fixed-order={grading.fixedOrder.join(',')}>
          <div class="wd-section-head">
            <h4>그레이딩 3단 고정 블록 <span>효과 스택 최상단 · 비파괴</span></h4>
            <span class="w3-badge">Look LUT · 피부톤 가드 · 필름 질감</span>
          </div>

          <div class="grade-row" data-testid="wedding-grade-look-lut">
            <div class="grade-label">
              <strong>1. Look LUT</strong>
              <span>.cube 33 · {grading.lookLut.file.split('/').pop()}</span>
            </div>
            <div class="seg">
              <button type="button" class:active={grading.lookLut.mode === 'color'} data-testid="wedding-lut-mode-color" disabled={busy} onclick={() => setLutMode('color')}>컬러 컷</button>
              <button type="button" class:active={grading.lookLut.mode === 'bw'} data-testid="wedding-lut-mode-bw" disabled={busy} onclick={() => setLutMode('bw')}>흑백 컷</button>
            </div>
            <label class="mix-slider">
              <span>Mix</span>
              <span class="slider-wrap">
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={Math.round((grading.lookLut.mix ?? 0.7) * 100)}
                  data-testid="wedding-lut-mix"
                  onchange={onMixChange}
                />
                <i class="tick tick-70" style="left:70%" data-testid="wedding-lut-tick-70" title="컬러 컷 자석 틱 70%"></i>
                <i class="tick tick-100" style="left:100%" data-testid="wedding-lut-tick-100" title="흑백 컷 자석 틱 100%"></i>
              </span>
              <em data-testid="wedding-lut-mix-value">{Math.round((grading.lookLut.mix ?? 0.7) * 100)}%</em>
            </label>
            <span class="tick-note">자석 틱 · 컬러 70 / 흑백 100</span>
          </div>

          <div class="grade-row" data-testid="wedding-grade-skin-guard" data-enabled={grading.skinGuard.enabled ? 'true' : 'false'} data-level={grading.skinGuard.level}>
            <div class="grade-label">
              <strong>2. 피부톤 가드</strong>
              <span>기본 ON · 표준/강함</span>
            </div>
            <label class="w3-toggle">
              <input type="checkbox" checked={grading.skinGuard.enabled} data-testid="wedding-skin-guard-toggle" onchange={setSkinEnabled} /> {grading.skinGuard.enabled ? 'ON' : 'OFF'}
            </label>
            <div class="seg">
              <button type="button" class:active={grading.skinGuard.level === 'standard'} data-testid="wedding-skin-guard-standard" disabled={busy} onclick={() => setSkinLevel('standard')}>표준</button>
              <button type="button" class:active={grading.skinGuard.level === 'strong'} data-testid="wedding-skin-guard-strong" disabled={busy} onclick={() => setSkinLevel('strong')}>강함</button>
            </div>
          </div>

          <div class="grade-row texture-row" data-testid="wedding-grade-film-texture" data-baked="false" data-separate="true">
            <div class="grade-label">
              <strong>3. 필름 질감</strong>
              <span>그레인·비네트 분리 레이어 · 베이킹 없음</span>
            </div>
            <div class="texture-group">
              <span>그레인</span>
              <div class="seg">
                {#each ['off', 'subtle', 'editorial'] as preset}
                  <button type="button" class:active={grading.filmTexture.grain === preset} data-testid={`wedding-texture-grain-${preset}`} disabled={busy} onclick={() => setTexture('grain', preset as 'off' | 'subtle' | 'editorial')}>{preset === 'off' ? 'Off' : preset === 'subtle' ? 'Subtle' : 'Editorial'}</button>
                {/each}
              </div>
            </div>
            <div class="texture-group">
              <span>비네트</span>
              <div class="seg">
                {#each ['off', 'subtle', 'editorial'] as preset}
                  <button type="button" class:active={grading.filmTexture.vignette === preset} data-testid={`wedding-texture-vignette-${preset}`} disabled={busy} onclick={() => setTexture('vignette', preset as 'off' | 'subtle' | 'editorial')}>{preset === 'off' ? 'Off' : preset === 'subtle' ? 'Subtle' : 'Editorial'}</button>
                {/each}
              </div>
            </div>
          </div>

          <div class="grade-compare" data-testid="wedding-grade-compare" data-match={gradePlan.match ? 'true' : 'false'} data-mode={grading.lookLut.mode} data-mix={grading.lookLut.mix}>
            <div class="compare-frame">
              <span>적용 전</span>
              <div class="scene" data-testid="wedding-grade-before">
                <svg viewBox="0 0 160 90" role="img" aria-label="그레이딩 전후 비교 원본">
                  <rect width="160" height="90" fill="#7fa8c9" />
                  <rect y="56" width="160" height="34" fill="#6f8f5c" />
                  <circle cx="42" cy="38" r="16" fill="#d7b08c" />
                  <path d="M26 36c2-14 30-14 32 0-6-6-26-6-32 0z" fill="#3a2f28" />
                  <rect x="27" y="54" width="30" height="22" rx="4" fill="#e8e2d6" />
                  <circle cx="112" cy="34" r="13" fill="#d7b08c" />
                  <path d="M99 32c2-11 24-11 26 0-5-5-21-5-26 0z" fill="#3a2f28" />
                  <rect x="98" y="47" width="28" height="20" rx="4" fill="#d9c7b4" />
                </svg>
              </div>
            </div>
            <div class="compare-frame">
              <span>적용 후 · Mix {Math.round(grading.lookLut.mix * 100)}%</span>
              <div class="scene after" style={`filter:${gradePlan.previewCssFilter}`} data-testid="wedding-grade-after" data-filter={gradePlan.previewCssFilter}>
                <svg viewBox="0 0 160 90" role="img" aria-label="그레이딩 적용 후">
                  <rect width="160" height="90" fill="#7fa8c9" />
                  <rect y="56" width="160" height="34" fill="#6f8f5c" />
                  <circle cx="42" cy="38" r="16" fill="#d7b08c" />
                  <path d="M26 36c2-14 30-14 32 0-6-6-26-6-32 0z" fill="#3a2f28" />
                  <rect x="27" y="54" width="30" height="22" rx="4" fill="#e8e2d6" />
                  <circle cx="112" cy="34" r="13" fill="#d7b08c" />
                  <path d="M99 32c2-11 24-11 26 0-5-5-21-5-26 0z" fill="#3a2f28" />
                  <rect x="98" y="47" width="28" height="20" rx="4" fill="#d9c7b4" />
                </svg>
                {#if gradePlan.effective.grain.strength > 0}
                  <i class="grain-overlay" style={`opacity:${gradePlan.preview.grainOpacity}`}></i>
                {/if}
                {#if gradePlan.preview.vignetteStrength > 0}
                  <i class="vignette-overlay" style={`opacity:${gradePlan.preview.vignetteStrength}`}></i>
                {/if}
              </div>
            </div>
            <div class="compare-meta">
              <strong data-testid="wedding-grade-plan-match" data-match={gradeMatchShown ? 'true' : 'false'} data-plan-match={gradePlan.match ? 'true' : 'false'} data-monitor-match={gradeMonitorMatches ? 'true' : 'false'}>{gradeMatchShown ? '미리보기 = 출력 일치' : (gradeMonitorMatches === false ? '출력 반영 대기 · 그레이딩 적용 필요' : '미리보기/출력 불일치')}</strong>
              <details data-testid="wedding-grade-advanced">
                <summary>고급 정보</summary>
                <code data-testid="wedding-grade-preview-filter">{gradePlan.previewCssFilter}</code>
                <code data-testid="wedding-grade-output-filters">{gradePlan.outputFilters.join(' → ')}</code>
              </details>
              <span class="apply-note" data-testid="wedding-grade-applied-clip">{wedding.gradeAppliedClipId ? `적용 클립: ${wedding.gradeAppliedClipId}` : `대상 클립: ${selectedClipId ?? '선택 없음'}`}</span>
              {#if gradeTargetNotice}
                <p class="grade-target-notice" data-testid="wedding-grade-target-notice">{gradeTargetNotice}</p>
              {/if}
              <button type="button" class="wd-btn primary" data-testid="wedding-grade-apply-clip" disabled={busy || !selectedClipId || !onApplyGrade} onclick={applyGradeToClip}>{selectedClipId ? `${selectedClipId}에 그레이딩 적용` : '비디오 컷을 선택하세요'}</button>
            </div>
          </div>
        </section>

        <section class="w3-card w3-typo" data-testid="wedding-typography">
          <div class="wd-section-head">
            <h4>타이포 가드레일 <span>추천 페어 고정 핀 · 자막 절제</span></h4>
            <span class="w3-badge" data-amber={counter.amber ? 'true' : 'false'}>자막 {counter.count} / 7~9</span>
          </div>

          <div class="pinned-pair" data-testid="wedding-typography-pinned" data-pinned="true" data-fonts={pinnedFonts.join('|')}>
            <strong>추천 페어 고정 핀</strong>
            {#each pinnedFonts as font, i}
              <span class="font-chip" data-testid={`wedding-pinned-font-${i}`}>{i === 0 ? '제목' : '라틴'} · {font}</span>
            {/each}
          </div>

          <details
            class="font-accordion"
            data-testid="wedding-font-accordion"
            open={typography.accordionOpen}
            ontoggle={(e) => onAction({ action: 'set_font_accordion', open: e.currentTarget.open })}
          >
            <summary>다른 폰트 {foldedFonts.length}종 접힌 아코디언</summary>
            <div class="font-list">
              {#each foldedFonts as font}
                <span class="font-item" data-calligraphy={CALLIGRAPHY_FONTS.includes(font) ? 'true' : 'false'}>{font}</span>
              {/each}
            </div>
          </details>

          <div class="subtitle-bar-block" data-testid="wedding-subtitle-bar-blocked" data-black-bar-blocked="true" data-toggle-allowed="false">
            검정 자막바 프리셋·토글 차단
          </div>

          <div class="subtitle-stage" data-testid="wedding-subtitle-stage" data-canvas-width="1920" data-canvas-height="1080">
            <div class="stage-canvas">
              <div
                class="safe-zone"
                class:visible={guideVisible}
                data-testid="wedding-safe-zone-guide"
                data-visible={guideVisible ? 'true' : 'false'}
                data-width="1344"
                data-height="756"
                data-percent="15"
                data-auto-on="true"
              >
                <span>세이프존 15% · 1344×756</span>
              </div>
              {#if previewSub}
                <span
                  class="sub-line"
                  data-testid="wedding-subtitle-preview"
                  data-subtitle-id={previewSub.id}
                  data-single="true"
                  data-safe-bottom-ratio={WEDDING_SUBTITLE_STYLE.safeBottomRatio}
                  data-align="center"
                  data-font-family={WEDDING_SUBTITLE_STYLE.fontFamily}
                  style={`bottom:${(1 - WEDDING_SUBTITLE_STYLE.safeBottomRatio) * 100}%;color:${WEDDING_SUBTITLE_STYLE.textColor};text-shadow:${WEDDING_SUBTITLE_STYLE.shadow.offsetX}px ${WEDDING_SUBTITLE_STYLE.shadow.offsetY}px ${WEDDING_SUBTITLE_STYLE.shadow.blurPx}px ${WEDDING_SUBTITLE_STYLE.shadow.color};-webkit-text-stroke:${WEDDING_SUBTITLE_STYLE.stroke.widthPx}px ${WEDDING_SUBTITLE_STYLE.stroke.color}`}
                >{previewSub.text}</span>
              {/if}
            </div>
          </div>

          <div class="subtitle-controls">
            <button
              type="button"
              class="wd-btn"
              class:active={guideVisible}
              data-testid="wedding-subtitle-edit-toggle"
              disabled={busy}
              onclick={() => setSubtitleEditing(!guideVisible)}
            >{guideVisible ? '자막 편집 종료' : '자막 편집 시작'}</button>
            <input
              type="text"
              placeholder="자막 입력 (7~9회 절제)"
              value={subtitleDraft}
              data-testid="wedding-subtitle-input"
              onfocus={() => { if (!guideVisible) setSubtitleEditing(true); }}
              oninput={(e) => (subtitleDraft = e.currentTarget.value)}
              onkeydown={(e) => { if (e.key === 'Enter') submitSubtitle(); }}
            />
            <button type="button" class="wd-btn primary" data-testid="wedding-subtitle-add" disabled={busy} onclick={submitSubtitle}>+ 자막 추가</button>
            <button type="button" class="wd-btn" data-testid="wedding-subtitle-clear" disabled={busy || counter.count === 0} onclick={() => onAction({ action: 'clear_subtitles' })}>비우기</button>
          </div>

          <div
            class="subtitle-counter"
            class:target={counter.state === 'target'}
            class:warn={counter.warn}
            data-testid="wedding-subtitle-counter"
            data-count={counter.count}
            data-state={counter.state}
            data-warn={counter.warn ? 'true' : 'false'}
            data-amber={counter.amber ? 'true' : 'false'}
          >
            <strong>{counter.label}</strong>
            <span>실제 번인 자막 {burnInSubtitleCount}회 기준 · 권장 7~9 · 10회 이상 앰버 경고</span>
            <div class="counter-bar" aria-hidden="true">
              {#each Array.from({ length: Math.max(counter.count, 10) }) as _, i}
                <i class:on={i < counter.count} class:warn={counter.warn && i >= 9}></i>
              {/each}
            </div>
          </div>

          <div class="subtitle-list-w3" data-testid="wedding-subtitle-list">
            {#each typography.subtitles as sub, subIndex (sub.id)}
              <span class="sub-chip" data-subtitle-id={sub.id}>
                자막 {subIndex + 1} · {sub.text}
                <button type="button" aria-label={`자막 ${subIndex + 1} 삭제`} onclick={() => onAction({ action: 'remove_subtitle', id: sub.id })}>×</button>
              </span>
            {/each}
          </div>
        </section>
      </div>
    </section>
    {/if}

    {#if stage === 'deliver'}
    <section
      class="wd-w4"
      aria-label="W4 출력 프리셋·프리체크"
      data-testid="wedding-w4"
      data-preset-locked="true"
      data-precheck-ok={precheck.ok ? 'true' : 'false'}
      data-output-passed={outputReportCheck?.ok ? 'true' : 'false'}
      data-video-codec="h264"
      data-video-profile={W4_OUTPUT_PRESET.video.profile}
      data-video-level={W4_OUTPUT_PRESET.video.level}
      data-video-width={W4_OUTPUT_PRESET.video.width}
      data-video-height={W4_OUTPUT_PRESET.video.height}
      data-fps={W4_OUTPUT_PRESET.video.fps}
      data-rate-control={W4_OUTPUT_PRESET.video.rateControl}
      data-passes={W4_OUTPUT_PRESET.video.passes}
      data-bitrate-mbps={W4_OUTPUT_PRESET.video.bitrateMbps}
      data-audio-codec={W4_OUTPUT_PRESET.audio.codec}
      data-audio-sample-rate={W4_OUTPUT_PRESET.audio.sampleRate}
      data-audio-bitrate-kbps={W4_OUTPUT_PRESET.audio.bitrateKbps}
      data-faststart={W4_OUTPUT_PRESET.faststart ? 'true' : 'false'}
    >
      <div class="wd-section-head">
        <h4>W4 출력 프리셋 · 프리체크 <span>H.264 High@L4.2 · 1920×1080/24fps · VBR 2-pass 18Mbps · AAC 48kHz 320kbps · faststart</span></h4>
        <span class="w4-badge" data-testid="wedding-w4-preset-badge" data-locked="true">프리셋 잠금</span>
      </div>

      <div class="w4-preset-grid" data-testid="wedding-w4-preset">
        <span>MP4</span>
        <span>H.264 {W4_OUTPUT_PRESET.video.profile}@L{W4_OUTPUT_PRESET.video.level}</span>
        <span>{W4_OUTPUT_PRESET.video.width}×{W4_OUTPUT_PRESET.video.height} · {W4_OUTPUT_PRESET.video.fps}fps</span>
        <span>{W4_OUTPUT_PRESET.video.rateControl} {W4_OUTPUT_PRESET.video.passes}-pass · {W4_OUTPUT_PRESET.video.bitrateMbps}Mbps</span>
        <span>AAC {W4_OUTPUT_PRESET.audio.sampleRate / 1000}kHz · {W4_OUTPUT_PRESET.audio.bitrateKbps}kbps</span>
        <span>faststart</span>
        <span>블랙리더 {W4_OUTPUT_PRESET.blackLeader.beforeSeconds}s×2 ({W4_OUTPUT_PRESET.blackLeader.beforeFrames}f+{W4_OUTPUT_PRESET.blackLeader.afterFrames}f)</span>
        <span>라우드니스 {W4_OUTPUT_PRESET.loudness.targetLufs} LUFS ±{W4_OUTPUT_PRESET.loudness.toleranceLufs.toFixed(1)} · TP ≤ {W4_OUTPUT_PRESET.loudness.truePeakMaxDbtp.toFixed(1)} dBTP</span>
      </div>
      <div class="w4-pending" data-testid="wedding-w4-pending">
        블랙리더 · 라우드니스 · 세이프존은 출력 규격에 고정되어 있습니다
      </div>

      <div class="w4-grid">
        <div class="w4-precheck">
          <div class="w4-precheck-head">
            <strong
              data-testid="wedding-precheck-summary"
              data-pass={precheck.ok ? 'true' : 'false'}
              data-passed={precheck.passed}
              data-total={precheck.total}
            >{precheck.ok ? `프리체크 통과 ${precheck.passed}/${precheck.total}` : `출력 차단 · ${precheck.total - precheck.passed}건 실패`}</strong>
            <span>하나라도 실패하면 출력 차단 · 사유 표시</span>
          </div>
          <ul class="w4-checks">
            {#each precheck.checks as c (c.id)}
              <li
                data-testid={`wedding-precheck-${c.id}`}
                data-status={c.pass ? 'pass' : 'fail'}
                data-check-id={c.id}
              >
                <span class="w4-status" class:pass={c.pass} class:fail={!c.pass}>{c.pass ? 'PASS' : 'FAIL'}</span>
                <span class="w4-check-label">{c.label}</span>
                <span class="w4-check-detail">{c.detail}</span>
                {#if !c.pass && c.reason}
                  <em class="w4-reason" data-testid={`wedding-precheck-reason-${c.id}`}>{c.reason}</em>
                {/if}
              </li>
            {/each}
          </ul>
          {#if !precheck.ok}
            <div class="w4-block-reasons" data-testid="wedding-precheck-reasons">
              출력 차단 사유: {precheck.reasons.join(' · ')}
            </div>
          {/if}
          <div class="w4-actions">
            <button
              type="button"
              class="wd-btn"
              data-testid="wedding-loudness-btn"
              disabled={busy}
              onclick={runLoudness}
            >라우드니스 측정·정규화 (ebur128)</button>
            <button
              type="button"
              class="wd-btn primary"
              data-testid="wedding-output-btn"
              disabled={busy || !precheck.ok}
              onclick={runOutput}
            >출력 실행 (MP4)</button>
            <button
              type="button"
              class="wd-btn"
              data-testid="wedding-report-refresh-btn"
              disabled={busy}
              onclick={refreshOutputReport}
            >검증 리포트 조회</button>
          </div>
          {#if loudnessReport}
            <div
              class="w4-loudness"
              data-testid="wedding-loudness-report"
              data-pass={loudnessReport.pass ? 'true' : 'false'}
              data-integrated={loudnessReport.integratedLufs}
              data-true-peak={loudnessReport.truePeakDbtp}
            >
              <strong>라우드니스 {loudnessReport.pass ? 'PASS' : 'FAIL'}</strong>
              <span>I {Number(loudnessReport.integratedLufs ?? 0).toFixed(1)} LUFS · TP {Number(loudnessReport.truePeakDbtp ?? 0).toFixed(1)} dBTP · ebur128</span>
              <span>정규화 {loudnessReport.normalizedWav ? String(loudnessReport.normalizedWav).split('/').pop() : '-'}</span>
            </div>
          {/if}
        </div>

        <div class="w4-report">
          <div class="w4-report-head">
            <strong>출력 검증 리포트</strong>
            {#if outputReport}
              <span
                class="w4-status"
                class:pass={outputReportCheck?.ok}
                class:fail={!outputReportCheck?.ok}
                data-testid="wedding-output-report-status"
                data-pass={outputReportCheck?.ok ? 'true' : 'false'}
              >{outputReportCheck?.ok ? 'PASS' : 'FAIL'}</span>
            {:else}
              <span class="w4-muted">미실행</span>
            {/if}
          </div>
          {#if outputReport}
            <div
              class="w4-report-body"
              data-testid="wedding-output-report"
              data-pass={outputReportCheck?.ok ? 'true' : 'false'}
              data-output-path={outputReport.outputPath ?? ''}
            >
              <code>{outputReport.outputPath}</code>
              <span>ffprobe: {outputReport.ffprobe?.video?.codec} {outputReport.ffprobe?.video?.profile}@L{Number(outputReport.ffprobe?.video?.level ?? 0) / 10} · {outputReport.ffprobe?.video?.width}×{outputReport.ffprobe?.video?.height} · {outputReport.ffprobe?.video?.fps} · {outputReport.ffprobe?.video?.nbFrames}f</span>
              <span>bitrate: video {((outputReport.ffprobe?.video?.bitRate ?? 0) / 1e6).toFixed(2)}Mbps · audio {((outputReport.ffprobe?.audio?.bitRate ?? 0) / 1000).toFixed(0)}kbps · {outputReport.ffprobe?.audio?.sampleRate}Hz</span>
              <span>ebur128: I {Number(outputReport.ebur128?.integratedLufs ?? 0).toFixed(1)} LUFS · TP {Number(outputReport.ebur128?.truePeakDbtp ?? 0).toFixed(1)} dBTP · faststart {String(outputReport.faststart)}</span>
              <span>black leader: before max {Number(outputReport.blackLeader?.beforeMaxLuma ?? 0).toFixed(1)} · after max {Number(outputReport.blackLeader?.afterMaxLuma ?? 0).toFixed(1)}</span>
              <span>report: {outputReport.reportPath}</span>
            </div>
          {:else}
            <div class="w4-muted" data-testid="wedding-output-report-empty">출력 실행 후 ffprobe + ebur128 검증 리포트가 자동 저장됩니다.</div>
          {/if}
        </div>
      </div>
    </section>
    {/if}

    {#if stage === 'edit' || stage === 'deliver'}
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
        {#each slots as slot, slotIndex (slot.slotId)}
          {@const selected = selectedSlotId === slot.slotId}
          {@const approved = wfApproved(slot.slotId)}
          {@const slotLabel = `슬롯 ${slotIndex + 1}`}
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
            data-grade-mode={grading.lookLut.mode}
            data-grade-mix={grading.lookLut.mix}
            title={`${slotLabel} ${slot.actLabel} ${slot.kind} ${slot.startFrame}–${slot.endFrame}f`}
            onclick={() => selectSlot(slot)}
          >
            <strong>{slotLabel}</strong>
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

      <div class="w3-timeline-strip" data-testid="wedding-w3-timeline" data-grade-mode={grading.lookLut.mode} data-grade-mix={grading.lookLut.mix} data-subtitle-count={counter.count}>
        <span class="w3-strip-badge">LUT {grading.lookLut.mode === 'bw' ? '흑백' : '컬러'} {Math.round(grading.lookLut.mix * 100)}%</span>
        <span>피부톤 {grading.skinGuard.enabled ? 'ON' : 'OFF'} · {grading.skinGuard.level === 'strong' ? '강함' : '표준'}</span>
        <span>그레인 {grading.filmTexture.grain} · 비네트 {grading.filmTexture.vignette}</span>
        <span class="strip-sub" class:warn={counter.warn}>번인 자막 {counter.count} / 권장 7~9</span>
        <div class="strip-markers" aria-hidden="true">
          {#each typography.subtitles as sub (sub.id)}
            <i class="sub-marker" style={`left:${pct(slotFrame(sub.slotId))}%`} title={sub.text}></i>
          {/each}
        </div>
      </div>

      <div
        class="w4-timeline-strip"
        data-testid="wedding-w4-timeline"
        data-precheck-ok={precheck.ok ? 'true' : 'false'}
        data-output-passed={outputReportCheck?.ok ? 'true' : 'false'}
        data-leader-before="72"
        data-leader-after="72"
      >
        <span class="w4-strip-badge" class:blocked={!precheck.ok}>출력 게이트 {precheck.ok ? 'PASS' : 'BLOCKED'}</span>
        <span>블랙리더 72f + 72f · 141s/3384f</span>
        <span>18Mbps 2-pass · AAC 320k · faststart</span>
        <span>라우드니스 {loudnessReport?.pass ? 'PASS' : '미측정'}</span>
        <span>출력 검증 {outputReportCheck?.ok ? 'PASS' : '미실행'}</span>
      </div>

      <div class="snap-bar" data-testid="wedding-snap-bar">
        <span class="snap-slot">선택 슬롯 <strong>{selectedSlot ? `슬롯 ${Math.max(0, slots.findIndex((s) => s.slotId === selectedSlot.slotId)) + 1}` : '-'}</strong> · {selectedSlot?.actLabel ?? '-'} · {selectedSlot?.kind ?? '-'} · {selectedSlot?.startFrame ?? 0}–{selectedSlot?.endFrame ?? 0}f</span>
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
            {@const cardSlotIndex = slots.findIndex((s) => s.slotId === slot.slotId)}
            <div class="card-chip" data-testid={`wedding-card-${slot.slotId}`}>
              <strong>슬롯 {cardSlotIndex >= 0 ? cardSlotIndex + 1 : ''} {slot.card?.label}</strong>
              <span>타이포 자리 · {slot.card?.title} / {slot.card?.subtitle}</span>
              <em>{slot.card?.typography?.font} {slot.card?.typography?.sizePx}px</em>
            </div>
          {/each}
        </div>
        <div class="fallback-pool" data-testid="wedding-fallback-pool">
          <strong>예비 폴백 풀 {wedding.fallbackPool?.length ?? 0}장</strong>
          <div class="pool-list">
            {#each wedding.fallbackPool ?? [] as item, itemIndex (item.id)}
              <span class="pool-item" data-testid={`wedding-fallback-${item.id}`} title={item.file}>
                {#if item.thumbnail}
                  <img src={item.thumbnail} alt={item.label} />
                {/if}
                <em>후보 {itemIndex + 1}</em>
              </span>
            {/each}
          </div>
        </div>
      </div>
    </section>
    {/if}
  </div>
</section>

<style>
  @font-face {
    font-family: 'Noto Serif KR';
    src: url('../../../assets/fonts/NotoSerifKR-Medium.ttf') format('truetype');
    font-weight: 400 600;
    font-style: normal;
    font-display: swap;
  }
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
  .wd-w3 { }
  .w3-grid { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 8px; }
  .w3-card {
    background: #101724;
    border: 1px solid #243047;
    border-radius: 8px;
    padding: 7px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .w3-badge {
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid #3a4a63;
    background: #172030;
    color: #b9c6d8;
    font-size: 9px;
    font-weight: 700;
    white-space: nowrap;
  }
  .w3-badge[data-amber='true'] {
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .grade-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 5px 6px;
    border-radius: 6px;
    background: #0b111a;
    border: 1px solid #223049;
  }
  .grade-label { display: flex; flex-direction: column; gap: 1px; min-width: 130px; }
  .grade-label strong { color: #f8fafc; font-size: 10px; }
  .grade-label span { color: #7f8ea3; font-size: 9px; }
  .seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 5px; background: #121b29; border: 1px solid #2a3950; }
  .seg button {
    border: 1px solid transparent;
    background: transparent;
    color: #9fb0c7;
    border-radius: 4px;
    padding: 2px 6px;
    font-size: 9px;
    cursor: pointer;
  }
  .seg button.active { background: rgba(242, 163, 60, 0.16); border-color: #f2a33c; color: #ffd08a; font-weight: 700; }
  .seg button:disabled { opacity: 0.45; cursor: not-allowed; }
  .w3-toggle { display: inline-flex; align-items: center; gap: 4px; color: #dbe5f1; font-size: 9px; }
  .w3-toggle input { accent-color: #f2a33c; }
  .mix-slider { display: inline-flex; align-items: center; gap: 5px; color: #9fb0c7; font-size: 9px; }
  .slider-wrap { position: relative; display: inline-flex; align-items: center; width: 150px; height: 18px; }
  .slider-wrap input { width: 150px; accent-color: #f2a33c; }
  .slider-wrap .tick { position: absolute; top: 0; width: 1px; height: 18px; background: #f2a33c; pointer-events: none; opacity: 0.85; }
  .slider-wrap .tick-100 { background: #e2e8f0; }
  .mix-slider em { color: #ffd08a; font-style: normal; font-weight: 800; min-width: 32px; text-align: right; }
  .tick-note { color: #7f8ea3; font-size: 8px; }
  .texture-row { gap: 10px; }
  .texture-group { display: inline-flex; align-items: center; gap: 4px; color: #9fb0c7; font-size: 9px; }
  .grade-compare {
    display: grid;
    grid-template-columns: 150px 150px minmax(0, 1fr);
    gap: 7px;
    align-items: stretch;
    padding: 6px;
    border-radius: 6px;
    background: #0b111a;
    border: 1px solid #223049;
  }
  .compare-frame { display: flex; flex-direction: column; gap: 3px; color: #9fb0c7; font-size: 8px; }
  .scene { position: relative; width: 150px; height: 84px; border-radius: 5px; overflow: hidden; border: 1px solid #2f405a; background: #7fa8c9; }
  .scene svg { display: block; width: 100%; height: 100%; }
  .grain-overlay { position: absolute; inset: 0; pointer-events: none; background-image: radial-gradient(rgba(255,255,255,0.18) 0.5px, transparent 0.6px); background-size: 3px 3px; }
  .vignette-overlay { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(circle at 50% 50%, transparent 42%, rgba(0,0,0,0.85) 100%); }
  .compare-meta { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .compare-meta strong { color: #7ddba6; font-size: 10px; }
  .compare-meta strong[data-match='false'] { color: #fca5a5; }
  .compare-meta code { display: block; color: #ffd08a; font-size: 8px; word-break: break-all; line-height: 1.35; }
  .apply-note { color: #8fa3bd; font-size: 8px; }
  .pinned-pair { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; padding: 5px 6px; border-radius: 6px; background: #0b111a; border: 1px solid #223049; }
  .pinned-pair strong { color: #ffd08a; font-size: 9px; }
  .font-chip { padding: 2px 6px; border-radius: 999px; background: rgba(242, 163, 60, 0.12); border: 1px solid rgba(242, 163, 60, 0.5); color: #ffe0b0; font-size: 9px; font-weight: 700; }
  .font-accordion { border-radius: 6px; background: #0b111a; border: 1px solid #223049; padding: 4px 6px; }
  .font-accordion summary { cursor: pointer; color: #9fb0c7; font-size: 9px; }
  .font-list { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 5px; }
  .font-item { padding: 1px 5px; border-radius: 4px; background: #141e2e; border: 1px solid #2a3950; color: #b9c6d8; font-size: 8px; }
  .font-item[data-calligraphy='true'] { color: #9aa8bb; }
  .subtitle-bar-block { align-self: flex-start; padding: 2px 6px; border-radius: 4px; border: 1px solid #3a4a63; background: #141e2e; color: #9aa8bb; font-size: 9px; }
  .subtitle-stage { border-radius: 6px; border: 1px solid #2a3950; background: #0b111a; padding: 5px; }
  .stage-canvas { position: relative; aspect-ratio: 16 / 9; width: 100%; max-width: 337.77px; max-height: 190px; margin-inline: auto; border-radius: 4px; overflow: hidden; background: #1b2637; border: 1px solid #2f405a; container-type: inline-size; }
  .safe-zone {
    position: absolute;
    left: 15%;
    top: 15%;
    width: 70%;
    height: 70%;
    border: 1px dashed rgba(125, 211, 252, 0.35);
    box-sizing: border-box;
    display: flex;
    align-items: flex-start;
    justify-content: flex-start;
    opacity: 0.35;
    transition: opacity 0.12s ease;
  }
  .safe-zone.visible { border: 1px solid #7dd3fc; opacity: 1; background: rgba(125, 211, 252, 0.06); }
  .safe-zone span { padding: 1px 4px; background: rgba(11, 17, 26, 0.82); color: #7dd3fc; font-size: 8px; font-weight: 700; }
  .sub-line { position: absolute; z-index: 2; display: block; left: 0; right: 0; width: 100%; padding: 0 15%; box-sizing: border-box; background: transparent; text-align: center; font-family: 'Noto Serif KR', 'Cormorant Garamond', serif; font-weight: 500; font-size: 2.5cqw; line-height: 1.25; white-space: pre-wrap; overflow-wrap: anywhere; }
  .subtitle-controls { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
  .subtitle-controls input { flex: 1 1 120px; min-width: 90px; background: #0f1724; border: 1px solid #2e3b52; border-radius: 4px; color: #e2e8f0; font-size: 10px; padding: 3px 5px; }
  .wd-btn.active { border-color: #7dd3fc; color: #7dd3fc; }
  .subtitle-counter { display: flex; flex-direction: column; gap: 3px; padding: 5px 6px; border-radius: 6px; background: #0b111a; border: 1px solid #223049; }
  .subtitle-counter strong { color: #cbd5e1; font-size: 10px; }
  .subtitle-counter span { color: #7f8ea3; font-size: 8px; }
  .subtitle-counter.target { border-color: rgba(87, 201, 138, 0.6); }
  .subtitle-counter.target strong { color: #7ddba6; }
  .subtitle-counter.warn { border-color: var(--mc-tungsten-amber, #f2a33c); background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.12)); }
  .subtitle-counter.warn strong { color: var(--mc-tungsten-amber-hover, #ffd08a); }
  .counter-bar { display: flex; gap: 2px; }
  .counter-bar i { width: 9px; height: 4px; border-radius: 2px; background: #1e293b; }
  .counter-bar i.on { background: #57c98a; }
  .counter-bar i.on.warn { background: #f2a33c; }
  .subtitle-list-w3 { display: flex; flex-wrap: wrap; gap: 3px; max-height: 46px; overflow: auto; }
  .sub-chip { display: inline-flex; align-items: center; gap: 3px; padding: 1px 5px; border-radius: 4px; background: #141e2e; border: 1px solid #2a3950; color: #b9c6d8; font-size: 8px; }
  .sub-chip button { border: none; background: transparent; color: #fca5a5; cursor: pointer; font-size: 9px; padding: 0 1px; }
  .w3-timeline-strip { position: relative; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; padding: 4px 6px; border-radius: 6px; background: #0b111a; border: 1px solid #243047; color: #9fb0c7; font-size: 9px; }
  .w3-strip-badge { color: #ffd08a; font-weight: 800; }
  .strip-sub.warn { color: #f2a33c; font-weight: 800; }
  .strip-markers { position: relative; flex: 1 1 100px; height: 6px; min-width: 80px; background: #111a28; border-radius: 3px; overflow: hidden; }
  .sub-marker { position: absolute; top: 0; bottom: 0; width: 2px; background: #7dd3fc; }
  @media (max-width: 900px) {
    .mood-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .w3-grid { grid-template-columns: 1fr; }
    .grade-compare { grid-template-columns: 1fr 1fr; }
  }

  .wd-w4 {
    background: #101724;
    border: 1px solid #243047;
    border-radius: 8px;
    padding: 7px;
  }
  .w4-badge {
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(87, 201, 138, 0.55);
    background: rgba(87, 201, 138, 0.12);
    color: #7ddba6;
    font-size: 10px;
    font-weight: 700;
    white-space: nowrap;
  }
  .w4-preset-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 5px;
  }
  .w4-preset-grid span {
    padding: 2px 6px;
    border-radius: 4px;
    background: #172030;
    border: 1px solid #2e3b52;
    color: #cbd5e1;
    font-size: 9px;
  }
  .w4-pending {
    color: #ffd08a;
    font-size: 9px;
    margin-bottom: 6px;
  }
  .w4-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
    gap: 8px;
  }
  .w4-precheck, .w4-report {
    background: #0c121d;
    border: 1px solid #243047;
    border-radius: 6px;
    padding: 7px;
    min-width: 0;
  }
  .w4-precheck-head, .w4-report-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 5px;
  }
  .w4-precheck-head span { color: #7f8ea3; font-size: 9px; }
  .w4-checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .w4-checks li {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding: 3px 5px;
    border-radius: 4px;
    background: #131c2b;
    border: 1px solid #223047;
  }
  .w4-checks li[data-status="fail"] { border-color: rgba(239, 107, 107, 0.55); background: rgba(239, 107, 107, 0.08); }
  .w4-status {
    font-size: 9px;
    font-weight: 800;
    padding: 1px 5px;
    border-radius: 999px;
    background: #252c35;
    color: #cbd5e1;
  }
  .w4-status.pass { background: rgba(87, 201, 138, 0.14); color: #7ddba6; }
  .w4-status.fail { background: rgba(239, 107, 107, 0.14); color: #ff9b9b; }
  .w4-check-label { color: #e2e8f0; font-weight: 600; }
  .w4-check-detail { color: #8fa3bd; font-size: 9px; }
  .w4-reason { color: #ff9b9b; font-size: 9px; font-style: normal; margin-left: auto; }
  .w4-block-reasons {
    margin-top: 5px;
    color: #ff9b9b;
    font-size: 9px;
    font-weight: 600;
  }
  .w4-actions { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
  .w4-loudness {
    margin-top: 6px;
    padding: 5px 6px;
    border-radius: 5px;
    background: #131c2b;
    border: 1px solid #2e3b52;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    font-size: 9px;
    color: #9fb0c7;
  }
  .w4-loudness[data-pass="false"] { border-color: rgba(239, 107, 107, 0.55); }
  .w4-loudness strong { color: #7ddba6; }
  .w4-loudness[data-pass="false"] strong { color: #ff9b9b; }
  .w4-report-body { display: grid; gap: 3px; font-size: 9px; color: #9fb0c7; }
  .w4-report-body code { color: #dbe5f1; word-break: break-all; font-size: 9px; }
  .w4-muted { color: #7f8ea3; font-size: 9px; }
  .w4-timeline-strip {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
    padding: 5px 6px;
    border-radius: 5px;
    background: #0c121d;
    border: 1px solid #243047;
    color: #9fb0c7;
    font-size: 9px;
  }
  .w4-strip-badge {
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(87, 201, 138, 0.14);
    color: #7ddba6;
    font-weight: 700;
  }
  .w4-strip-badge.blocked { background: rgba(239, 107, 107, 0.14); color: #ff9b9b; }
</style>
