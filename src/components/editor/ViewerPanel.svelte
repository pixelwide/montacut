<script lang="ts">
  import { untrack } from 'svelte';
  import { buildPreviewPngUrl } from '../../lib/editor/api';
  import { titlePlateStore } from '../../lib/editor/titlePlateStore.svelte';
  import { contrastRatio, parseHexColor } from '../../modules/montacut-titleplate.mjs';
  import {
    PREVIEW_SPLIT_DEFAULTS,
    previewSplitDividerPercent,
    previewSplitRatioFromPointer,
    type PreviewSplitMode,
    type PreviewSplitSettings,
  } from '../../lib/editor/previewSplit';
  import { detectHostOs, type HostOs } from '../../lib/editor/hostPlatform';
  import type { Language } from '../../lib/i18n';
  import { formatBindingBadge } from '../../lib/editor/keymap';
  import { ACTION_CATALOG, type ActionId, type KeyBinding } from '../../lib/editor/keymapPresets';
  import EditorIcon, { type EditorIconName } from './EditorIcon.svelte';
  import { formatTimecode, fpsToFloat } from '../../lib/editor/timelineMath';
  import { isDisabledPreviewSlot } from '../../lib/editor/u10Review';
  import {
    aspectStateFromProject,
    buildAspectPopupModel,
    resolveAspectPreset,
  } from '../../modules/monta-aspect-ratio-icon-popup-ui-prep.mjs';
  import {
    describePreviewGap,
    projectHasPreviewVisualAtFrame,
    resolvePreviewUrlFrame,
  } from '../../modules/preview-visual-frame.mjs';
  import {
    drawVisualizerFrame,
    moveVisualizerRect,
    normalizeVisualizerOptions,
    resizeVisualizerRect,
    visualizerFrameAt,
    visualizerRectPixels,
    visualizerResizeHandleAt,
  } from '../../modules/sound-visualizer.mjs';
  import {
    computeCanvasGuideGeometry,
    getSafeAreaGuideToggleButtons,
  } from '../../modules/preview-safe-area-guide.mjs';
  import type {
    JsonProject,
    PreviewBranchSlot,
    SessionViewState,
  } from '../../lib/editor/types';

  interface Props {
    project: JsonProject;
    language?: Language;
    viewState: SessionViewState;
    playheadFrame: number;
    previewFrame?: number | null;
    previewFrameKind?: 'drag' | 'hover' | null;
    detachedVisible: boolean;
    surfaceMode: string;
    isPlaying: boolean;
    playbackRate: number;
    decodeMs: number;
    presentMs: number;
    avDriftMs: number;
    cacheHit: boolean;
    scrubCacheEnabled: boolean;
    showSafeArea: boolean;
    showTimecode: boolean;
    showSubtitles: boolean;
    previewSplit?: PreviewSplitSettings;
    onTogglePreviewSplit?: (mode: PreviewSplitMode) => void;
    onPreviewSplitModeChange?: (mode: PreviewSplitMode) => void;
    onPreviewSplitRatioChange?: (ratio: number) => void;
    branchSlots: PreviewBranchSlot[];
    keymap?: Partial<Record<ActionId, KeyBinding | null>>;
    hostOs?: HostOs;
    previewWarning?: string | null;
    selQuery?: string;
    previewRevisionSuffix?: string | number;
    onPreviewStatus?: (state: 'loading' | 'ready' | 'error', detail?: string) => void;
    onTransport: (action: 'j_reverse' | 'k_stop' | 'l_forward' | 'toggle_play' | 'step_prev' | 'step_next' | 'prev_cut' | 'next_cut') => void;
    onSetIn: () => void;
    onSetOut: () => void;
    onToggleOverlay: (which: 'safe' | 'tc' | 'sub') => void;
    onToggleDetached: () => void;
    onFocusMain: () => void;
    onSelectBranch: (branchId: string | null) => void;
    onSelectAspect?: (aspectId: string) => void | Promise<void>;
    aspectBusy?: boolean;
    visualizerEnabled?: boolean;
    visualizerOptions?: Record<string, any>;
    visualizerSequence?: any | null;
    onVisualizerRectChange?: (rect: { x: number; y: number; w: number; h: number }) => void;
    onToggleVisualizer?: () => void;
    safeAreaGuide?: any | null;
    onToggleSafeAreaGuideLayer?: (layer: string) => void;
  }

  let {
    project,
    language = 'ko',
    viewState,
    playheadFrame,
    previewFrame = null,
    previewFrameKind = null,
    detachedVisible,
    surfaceMode,
    isPlaying,
    playbackRate,
    decodeMs,
    presentMs,
    avDriftMs,
    cacheHit,
    scrubCacheEnabled,
    showSafeArea,
    showTimecode,
    showSubtitles,
    previewSplit = PREVIEW_SPLIT_DEFAULTS,
    onTogglePreviewSplit = undefined,
    onPreviewSplitModeChange = undefined,
    onPreviewSplitRatioChange = undefined,
    branchSlots,
    keymap = {},
    hostOs: hostOsProp,
    previewWarning = null,
    selQuery = '',
    previewRevisionSuffix = '',
    onPreviewStatus,
    onTransport,
    onSetIn,
    onSetOut,
    onToggleOverlay,
    onToggleDetached,
    onFocusMain,
    onSelectBranch,
    onSelectAspect = undefined,
    aspectBusy = false,
    visualizerEnabled = false,
    visualizerOptions = {},
    visualizerSequence = null,
    onVisualizerRectChange = undefined,
    onToggleVisualizer = undefined,
    safeAreaGuide = null,
    onToggleSafeAreaGuideLayer = undefined,
  }: Props = $props();

  const tr = (ko: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : ko);

  function splitSummary(): string {
    if (previewSplit.mode === 'off') return tr('분할 없음', 'No split', '分割なし');
    const pct = Math.round(previewSplitDividerPercent(previewSplit));
    const axisKo = previewSplit.mode === 'left_right' ? '좌우' : '상하';
    return tr(
      `${axisKo} 분할 · 적용 전 ${pct}% / 적용 후 ${100 - pct}%`,
      `${previewSplit.mode === 'left_right' ? 'Left/Right' : 'Top/Bottom'} split · Before ${pct}% / After ${100 - pct}%`,
      `${previewSplit.mode === 'left_right' ? '左右' : '上下'}分割 · 適用前 ${pct}% / 適用後 ${100 - pct}%`
    );
  }

  function safeGuideLabel(btn: { layer: string; label: string }): string {
    if (btn.label === '세이프존 15% · 각 변 15% 인셋')
      return tr('세이프존 15% · 각 변 15% 인셋', 'Safe zone 15% · 15% inset on each side', 'セーフゾーン 15% · 各辺 15% インセット');
    switch (btn.layer) {
      case 'actionSafe':
        return tr('액션 안전영역', 'Action safe area', 'アクションセーフエリア');
      case 'subtitleSafe':
        return tr('자막 안전영역', 'Subtitle safe area', '字幕セーフエリア');
      case 'titleSafe':
        return tr('타이틀 안전영역', 'Title safe area', 'タイトルセーフエリア');
      case 'center':
        return tr('중앙 가이드', 'Center guide', '中央ガイド');
      case 'thirds':
        return tr('삼분할 가이드', 'Rule-of-thirds guide', '三分割ガイド');
      default:
        return btn.label;
    }
  }

  function safeGuideShortLabel(btn: { layer: string; shortLabel: string }): string {
    if (btn.shortLabel === '세이프존 15%')
      return tr('세이프존 15%', 'Safe zone 15%', 'セーフゾーン 15%');
    switch (btn.layer) {
      case 'actionSafe':
        return tr('액션 93%', 'Action 93%', 'アクション 93%');
      case 'subtitleSafe':
        return tr('자막 90%', 'Subtitle 90%', '字幕 90%');
      case 'titleSafe':
        return tr('타이틀 90%', 'Title 90%', 'タイトル 90%');
      case 'center':
        return tr('중앙', 'Center', '中央');
      case 'thirds':
        return tr('삼분할', 'Thirds', '三分割');
      default:
        return btn.shortLabel;
    }
  }

  const safeAreaGuideGeometry = $derived(
    safeAreaGuide ? computeCanvasGuideGeometry(safeAreaGuide) : null,
  );
  const safeAreaGuideButtons = $derived(
    safeAreaGuide ? getSafeAreaGuideToggleButtons(safeAreaGuide) : [],
  );

  const hostOs = hostOsProp ?? detectHostOs();

  function actionLabel(actionId: ActionId, fallback: string): string {
    const action = ACTION_CATALOG.find((a) => a.id === actionId);
    if (!action) return fallback;
    return language === 'ja' ? action.labelJa : language === 'en' ? action.labelEn : action.labelKo;
  }
  function keyHint(actionId: ActionId): string {
    const binding = keymap[actionId];
    if (!binding) return '';
    const badge = formatBindingBadge(binding, hostOs);
    return badge === '미할당' ? '' : badge;
  }
  function tip(actionId: ActionId, fallback: string): string {
    const label = actionLabel(actionId, fallback);
    const hint = keyHint(actionId);
    return hint ? `${label} · ${hint}` : label;
  }
  const previewBackend = hostOs === 'macos' ? 'CAMetalLayer' : tr('분리 미리보기 표면', 'Detached preview surface', '分離プレビュー画面');
  const fps = $derived(project.timeline.sequence.fps);
  const seq = $derived(project.timeline.sequence);
  const previewNotice = $derived.by(() => {
    if (previewWarning) return previewWarning;
    const branchId = viewState.preview_branch_id ?? null;
    const which =
      branchId === null
        ? tr('원안', 'Original', '原案')
        : tr(`후보 ${branchId}`, `Candidate ${branchId}`, `候補 ${branchId}`);
    return tr(
      `읽기 전용 미리보기 (${which}) · 전환만으로 개정 rev=${project.current_rev} 불변 · 명시 적용 버튼 후에만 변경`,
      `Read-only preview (${which}) · switching alone keeps revision rev=${project.current_rev} unchanged · changes only after the explicit apply button`,
      `読み取り専用プレビュー（${which}）· 切り替えだけでは改訂 rev=${project.current_rev} は不変 · 明示的な適用ボタンの後にのみ変更`
    );
  });
  const previewFrameValue = $derived(previewFrame ?? playheadFrame);
  // During a drag, the draft target frame can be an empty gap in the current
  // (pre-commit) timeline, which would render a black gap frame. Keep showing
  // the actual playhead preview until the target frame has visual content.
  const previewUrlFrame = $derived(
    resolvePreviewUrlFrame({
      project,
      previewFrame: previewFrame ?? null,
      playheadFrame: previewFrameValue,
    })
  );
  let previewRetryAttempt = $state(0);
  const previewFrameHasVisual = $derived(
    projectHasPreviewVisualAtFrame(project, previewUrlFrame)
  );
  const titlePlateEditing = $derived(titlePlateStore.editing);
  const titlePlateOverlayUrl = $derived(titlePlateStore.editing ? titlePlateStore.previewDataUrl : '');
  const previewPngUrl = $derived.by(() => {
    const base = buildPreviewPngUrl({
      timelineFrame: previewUrlFrame,
      showSafeArea,
      showTimecode,
      showSubtitles,
      branch: viewState.preview_branch_id ?? '',
      selQuery,
      maxWidth: 960,
      maxHeight: 540,
      revision: `${project.project_id}:${project.current_rev}${previewRevisionSuffix ? `:tp${previewRevisionSuffix}` : ''}`,
      split: previewSplit,
      includeTitlePlate: !titlePlateEditing,
    });
    return previewRetryAttempt > 0 ? `${base}&attempt=${previewRetryAttempt}` : base;
  });

  // 전/후 비교 분할: 미리보기 PNG는 서버가 합성하고, 여기서는 분할선 드래그와
  // 적용 전/후 라벨만 오버레이한다 (출력 파이프라인과 무관한 미리보기 전용).
  let splitLayersEl: HTMLDivElement | undefined = $state();
  let splitOverlayEl: HTMLDivElement | undefined = $state();
  let stageEl: HTMLDivElement | undefined = $state();
  let splitDragging = $state(false);
  let stageBox = $state({ width: 0, height: 0 });
  const splitActive = $derived(previewSplit.mode !== 'off');
  const splitDividerPct = $derived(previewSplitDividerPercent(previewSplit));
  // The preview stage box can be wider/taller than the 16:9 video content.
  // Compute the exact contain-fit content rectangle and size `.preview-layers`
  // to it so guides/visualizer/title overlays can never spill outside the
  // actual video boundary (WYSIWYG).
  const previewContentRect = $derived.by(() => {
    const bw = stageBox.width;
    const bh = stageBox.height;
    const sw = Math.max(1, Number(seq.width) || 1);
    const sh = Math.max(1, Number(seq.height) || 1);
    if (bw <= 0 || bh <= 0) return { width: 0, height: 0 };
    const scale = Math.min(bw / sw, bh / sh);
    return {
      width: Math.max(1, Math.round(sw * scale)),
      height: Math.max(1, Math.round(sh * scale)),
    };
  });
  const splitContentRect = $derived.by(() => {
    const width = previewContentRect.width;
    const height = previewContentRect.height;
    return { left: 0, top: 0, width, height };
  });
  const titleSafeZoneRect = $derived.by(() => {
    const c = previewContentRect;
    if (c.width <= 0 || c.height <= 0) return { left: 0, top: 0, width: 0, height: 0 };
    const x = c.width * 0.15;
    const y = c.height * 0.15;
    return {
      left: x,
      top: y,
      width: c.width - x * 2,
      height: c.height - y * 2,
    };
  });

  $effect(() => {
    const el = stageEl;
    if (!el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      const width = Math.round(r.width);
      const height = Math.round(r.height);
      if (stageBox.width !== width || stageBox.height !== height) {
        stageBox = { width, height };
      }
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  });

  function handleSplitPointerDown(ev: PointerEvent) {
    if (!splitActive) return;
    ev.preventDefault();
    ev.stopPropagation();
    splitDragging = true;
    try {
      (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  }

  function handleSplitPointerMove(ev: PointerEvent) {
    if (!splitDragging || !splitActive || !splitOverlayEl) return;
    ev.preventDefault();
    const box = splitOverlayEl.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    onPreviewSplitRatioChange?.(
      previewSplitRatioFromPointer(
        previewSplit.mode,
        { x: ev.clientX, y: ev.clientY },
        { left: box.left, top: box.top, width: box.width, height: box.height }
      )
    );
  }

  function handleSplitPointerUp(ev: PointerEvent) {
    if (!splitDragging) return;
    splitDragging = false;
    try {
      (ev.currentTarget as HTMLElement).releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  }

  function nudgeSplitRatio(delta: number) {
    if (!splitActive) return;
    onPreviewSplitRatioChange?.(previewSplit.ratio + delta);
  }

  // Keep the last decoded preview frame on screen until the next frame is fully
  // loaded in a hidden layer, then swap atomically. Swapping the visible <img>
  // src directly clears its bitmap while the new PNG is fetched (B-03 blackout).
  type PreviewSlot = 'a' | 'b';
  let layerAUrl = $state('');
  let layerBUrl = $state('');
  let activeSlot = $state<PreviewSlot>('a');
  let layerASeq = 0;
  let layerBSeq = 0;
  let layerALoadedUrl = '';
  let layerBLoadedUrl = '';
  let previewRequestSeq = 0;
  let previewDisplayedSeq = 0;
  let previewLoadingSlot: PreviewSlot | null = null;
  let previewPendingUrl = '';
  let previewPendingSeq = 0;
  let previewInitialized = false;
  let previewStatus = $state<'loading' | 'ready' | 'error'>('loading');
  let previewError = $state<string | null>(null);
  let previewHasFrame = $state(false);

  $effect(() => {
    const status = previewStatus;
    const detail =
      describePreviewGap({
        status,
        hasFrame: previewHasFrame,
        project,
        frame: previewUrlFrame,
      }) ?? previewError ?? undefined;
    untrack(() => onPreviewStatus?.(status, detail));
  });

  function assignPreviewSlot(slot: PreviewSlot, url: string, seq: number): boolean {
    if (slot === 'a') {
      layerAUrl = url;
      layerASeq = seq;
    } else {
      layerBUrl = url;
      layerBSeq = seq;
    }
    const loadedUrl = slot === 'a' ? layerALoadedUrl : layerBLoadedUrl;
    if (loadedUrl === url) {
      previewLoadingSlot = null;
      if (seq > previewDisplayedSeq) {
        activeSlot = slot;
        previewDisplayedSeq = seq;
        previewHasFrame = true;
        previewStatus = 'ready';
        previewError = null;
      }
      return true;
    }
    previewLoadingSlot = slot;
    if (!previewHasFrame) {
      previewStatus = 'loading';
      previewError = null;
    }
    return false;
  }

  function queuePreviewUrl(url: string, seq: number) {
    if (!previewInitialized) {
      previewInitialized = true;
      activeSlot = 'a';
      assignPreviewSlot('a', url, seq);
      return;
    }
    if (!previewLoadingSlot) {
      const target: PreviewSlot = activeSlot === 'a' ? 'b' : 'a';
      if (assignPreviewSlot(target, url, seq)) loadNextPendingPreview();
      return;
    }
    previewPendingUrl = url;
    previewPendingSeq = seq;
  }

  function loadNextPendingPreview() {
    while (previewPendingSeq > previewDisplayedSeq && previewPendingUrl) {
      const nextSlot: PreviewSlot = activeSlot === 'a' ? 'b' : 'a';
      const nextUrl = previewPendingUrl;
      const nextSeq = previewPendingSeq;
      previewPendingUrl = '';
      previewPendingSeq = 0;
      if (!assignPreviewSlot(nextSlot, nextUrl, nextSeq)) return;
    }
  }

  function commitPreviewLayerLoad(slot: PreviewSlot, url: string) {
    const slotUrl = slot === 'a' ? layerAUrl : layerBUrl;
    const slotSeq = slot === 'a' ? layerASeq : layerBSeq;
    if (url !== slotUrl) return;
    if (slot === 'a') layerALoadedUrl = url;
    else layerBLoadedUrl = url;
    if (previewLoadingSlot === slot) previewLoadingSlot = null;
    if (slotSeq > previewDisplayedSeq) {
      activeSlot = slot;
      previewDisplayedSeq = slotSeq;
    }
    previewHasFrame = true;
    previewStatus = 'ready';
    previewError = null;
    loadNextPendingPreview();
  }

  function handlePreviewLayerLoad(slot: PreviewSlot, url: string, img: HTMLImageElement | null) {
    const slotUrl = slot === 'a' ? layerAUrl : layerBUrl;
    if (url !== slotUrl) return;
    // Hidden layers can finish loading without being decoded yet; decode before
    // making the layer visible so the swap never paints an empty bitmap.
    if (img && typeof img.decode === 'function') {
      img.decode()
        .then(() => commitPreviewLayerLoad(slot, url))
        .catch(() => {
          if (img.complete && img.naturalWidth > 0) commitPreviewLayerLoad(slot, url);
        });
    } else {
      commitPreviewLayerLoad(slot, url);
    }
  }

  function handlePreviewLayerError(slot: PreviewSlot, url: string) {
    const slotUrl = slot === 'a' ? layerAUrl : layerBUrl;
    if (url !== slotUrl) return;
    if (slot === 'a') layerALoadedUrl = '';
    else layerBLoadedUrl = '';
    if (previewLoadingSlot === slot) previewLoadingSlot = null;
    if (slot === activeSlot) {
      const otherSlot: PreviewSlot = slot === 'a' ? 'b' : 'a';
      const otherUrl = otherSlot === 'a' ? layerAUrl : layerBUrl;
      const otherLoadedUrl = otherSlot === 'a' ? layerALoadedUrl : layerBLoadedUrl;
      if (otherUrl && otherLoadedUrl === otherUrl) {
        activeSlot = otherSlot;
        previewHasFrame = true;
        previewStatus = 'ready';
        previewError = null;
      } else {
        previewHasFrame = false;
        previewStatus = 'error';
        previewError = tr('미리보기 프레임을 불러오지 못했습니다', "Couldn't load the preview frame", 'プレビューフレームを読み込めませんでした');
      }
    }
    loadNextPendingPreview();
  }

  function retryPreview() {
    previewRetryAttempt += 1;
    previewStatus = 'loading';
    previewError = null;
  }

  $effect(() => {
    const url = previewPngUrl;
    const seq = ++previewRequestSeq;
    untrack(() => queuePreviewUrl(url, seq));
  });

  const previewLayers = $derived.by(() => {
    const layers: Array<{ slot: PreviewSlot; url: string }> = [];
    if (activeSlot === 'a') {
      if (layerAUrl) layers.push({ slot: 'a', url: layerAUrl });
      if (layerBUrl) layers.push({ slot: 'b', url: layerBUrl });
    } else {
      if (layerBUrl) layers.push({ slot: 'b', url: layerBUrl });
      if (layerAUrl) layers.push({ slot: 'a', url: layerAUrl });
    }
    return layers;
  });

  // Actual composite contrast measurement: sample the base preview frame under
  // the title box, blend the dark scrim over each pixel, and report the worst
  // (brightest background) contrast ratio against the chosen text color.
  let contrastCanvas: HTMLCanvasElement | null = null;
  function measureTitleContrast() {
    if (!titlePlateStore.editing) return;
    const box = titlePlateStore.validation?.box;
    const img = splitLayersEl?.querySelector<HTMLImageElement>(`[data-testid="preview-frame-img-${activeSlot}"]`);
    if (!img || !img.complete || img.naturalWidth < 2 || img.naturalHeight < 2) return;
    if (!box || Number(box.w) <= 0 || Number(box.h) <= 0) return;
    const textRgb = parseHexColor(titlePlateStore.form.color);
    if (!textRgb) return;
    const scrim = Math.max(0, Math.min(255, Number(titlePlateStore.form.scrimAlpha) || 0));
    const keep = 1 - scrim / 255;
    const canvas = contrastCanvas ?? (contrastCanvas = document.createElement('canvas'));
    if (canvas.width !== img.naturalWidth) canvas.width = img.naturalWidth;
    if (canvas.height !== img.naturalHeight) canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const sx = canvas.width / Math.max(1, Number(seq.width) || 1);
    const sy = canvas.height / Math.max(1, Number(seq.height) || 1);
    const x0 = Math.max(0, Math.floor(Number(box.x) * sx));
    const y0 = Math.max(0, Math.floor(Number(box.y) * sy));
    const x1 = Math.min(canvas.width, Math.ceil((Number(box.x) + Number(box.w)) * sx));
    const y1 = Math.min(canvas.height, Math.ceil((Number(box.y) + Number(box.h)) * sy));
    const w = x1 - x0;
    const h = y1 - y0;
    if (w < 2 || h < 2) return;
    let data: Uint8ClampedArray;
    try {
      data = ctx.getImageData(x0, y0, w, h).data;
    } catch {
      return;
    }
    const step = Math.max(2, Math.floor(Math.min(w, h) / 48));
    let worst = Infinity;
    let worstRgb: [number, number, number] = [0, 0, 0];
    let samples = 0;
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const i = (y * w + x) * 4;
        const er = Math.round(data[i] * keep);
        const eg = Math.round(data[i + 1] * keep);
        const eb = Math.round(data[i + 2] * keep);
        const ratio = contrastRatio(textRgb, [er, eg, eb]);
        samples += 1;
        if (ratio < worst) {
          worst = ratio;
          worstRgb = [er, eg, eb];
        }
      }
    }
    if (!samples || !Number.isFinite(worst)) return;
    const backgroundHex =
      '#' +
      worstRgb
        .map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0'))
        .join('');
    titlePlateStore.setMeasuredContrast({
      ratio: Math.round(worst * 100) / 100,
      ok: worst >= 4.5,
      backgroundHex,
      scrimAlpha: scrim,
      samples,
    });
  }

  $effect(() => {
    void titlePlateStore.editing;
    void titlePlateStore.previewTick;
    void titlePlateStore.validation;
    void titlePlateStore.form.color;
    void titlePlateStore.form.scrimAlpha;
    void activeSlot;
    void previewHasFrame;
    if (typeof window === 'undefined') return;
    const timer = window.setTimeout(() => untrack(() => measureTitleContrast()), 30);
    return () => window.clearTimeout(timer);
  });

  let aspectPopupOpen = $state(false);
  const aspectState = $derived(aspectStateFromProject(project));
  const aspectTriggerGlyph = $derived(resolveAspectPreset(aspectState.aspect).glyph);
  const aspectPopup = $derived(
    aspectPopupOpen
      ? buildAspectPopupModel(aspectState, { language })
      : null
  );
  async function chooseAspect(aspectId: string) {
    if (aspectBusy) return;
    await onSelectAspect?.(aspectId);
    aspectPopupOpen = false;
  }

  // ── p63 사운드 비주얼라이저 미리보기 오버레이(드래그 이동·모서리 크기 조절) ──
  const visOptions = $derived(normalizeVisualizerOptions(visualizerOptions ?? {}));
  let visCanvas: HTMLCanvasElement | undefined = $state();
  let visCanvasTick = $state(0);
  let visDrag = $state<{ mode: string; startX: number; startY: number; rect: { x: number; y: number; w: number; h: number } } | null>(null);
  let visHover = $state<string | null>(null);
  const visFps = $derived(fpsToFloat(fps));

  const activeVisualizerClip = $derived.by(() => {
    const clip = project.timeline.clips.find((c) => {
      if (!c.enabled) return false;
      const track = project.timeline.tracks.find((t) => t.track_id === c.track_id);
      if (!track || track.kind !== 'video_overlay') return false;
      const asset = project.assets.find((a) => a.asset_id === c.asset_id);
      if (!asset || !asset.rel_path.toLowerCase().endsWith('.webm')) return false;
      return playheadFrame >= c.tl_range.start.num && playheadFrame < c.tl_range.end.num;
    });
    return clip ?? null;
  });

  function drawVisRectOverlay(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const r = visualizerRectPixels(visOptions.rect, w, h);
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = Math.max(1, Math.round(w / 500));
    ctx.strokeStyle = visDrag ? 'rgba(242,163,60,0.95)' : 'rgba(34,211,238,0.8)';
    ctx.strokeRect(r.x + 0.5, r.y + 0.5, Math.max(1, r.w - 1), Math.max(1, r.h - 1));
    ctx.setLineDash([]);
    const hs = Math.max(6, Math.round(Math.min(w, h) * 0.022));
    ctx.fillStyle = 'rgba(248,250,252,0.95)';
    ctx.strokeStyle = 'rgba(15,23,42,0.9)';
    ctx.lineWidth = 1;
    for (const [cx, cy] of [
      [r.x, r.y],
      [r.x + r.w, r.y],
      [r.x, r.y + r.h],
      [r.x + r.w, r.y + r.h],
    ]) {
      ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
      ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
    }
    ctx.restore();
  }

  function redrawVisualizer() {
    if (!visCanvas) return;
    const ctx = visCanvas.getContext('2d');
    if (!ctx) return;
    const w = visCanvas.width;
    const h = visCanvas.height;
    if (w < 2 || h < 2) return;
    if (!visualizerEnabled || !visualizerSequence) {
      ctx.clearRect(0, 0, w, h);
      return;
    }
    const sec = playheadFrame / Math.max(1, visFps);
    const seqStart = visualizerSequence.startSec ?? 0;
    const seqEnd = seqStart + (visualizerSequence.durationSec ?? 0);
    const frame = visualizerFrameAt(visualizerSequence, sec);
    // Once a transparent visualizer clip is active on the timeline, the engine
    // compositor draws it; keep only the editable outline unless the user drags.
    if (!frame || sec > seqEnd + 0.08 || (activeVisualizerClip && !visDrag)) {
      ctx.clearRect(0, 0, w, h);
      drawVisRectOverlay(ctx, w, h);
      return;
    }
    drawVisualizerFrame(ctx, frame, visOptions, w, h);
    drawVisRectOverlay(ctx, w, h);
  }

  $effect(() => {
    const canvas = visCanvas;
    if (!canvas) return;
    const sync = () => {
      const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
      const box = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(box.width * dpr));
      const h = Math.max(1, Math.round(box.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      // The canvas-size effect must not track the tick it writes, otherwise
      // Svelte re-runs it forever (effect_update_depth_exceeded).
      untrack(() => {
        visCanvasTick += 1;
      });
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(canvas);
    return () => ro.disconnect();
  });

  $effect(() => {
    // Dependencies: canvas size tick, playhead, analysis sequence, options, enabled.
    void visCanvasTick;
    void playheadFrame;
    void visualizerSequence;
    void visualizerEnabled;
    void activeVisualizerClip?.clip_id;
    void visDrag;
    void visOptions.style;
    void visOptions.barCount;
    void visOptions.reactionSpeed;
    void visOptions.peakHold;
    void visOptions.peakHoldMs;
    void visOptions.primaryColor;
    void visOptions.secondaryColor;
    void visOptions.peakColor;
    void visOptions.opacity;
    void visOptions.glow;
    void visOptions.rect.x;
    void visOptions.rect.y;
    void visOptions.rect.w;
    void visOptions.rect.h;
    untrack(() => redrawVisualizer());
  });

  function visPoint(ev: PointerEvent): { nx: number; ny: number } | null {
    if (!visCanvas) return null;
    const box = visCanvas.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    return { nx: (ev.clientX - box.left) / box.width, ny: (ev.clientY - box.top) / box.height };
  }

  function handleVisPointerDown(ev: PointerEvent) {
    if (!visualizerEnabled || !visualizerSequence) return;
    const p = visPoint(ev);
    if (!p) return;
    const r = visOptions.rect;
    const handle = visualizerResizeHandleAt(r, p.nx, p.ny, 0.035) as string | null;
    const inside = p.nx >= r.x && p.nx <= r.x + r.w && p.ny >= r.y && p.ny <= r.y + r.h;
    if (!handle && !inside) return;
    ev.preventDefault();
    ev.stopPropagation();
    visDrag = { mode: handle ?? 'move', startX: p.nx, startY: p.ny, rect: { x: r.x, y: r.y, w: r.w, h: r.h } };
    try {
      (ev.currentTarget as HTMLCanvasElement).setPointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  }

  function handleVisPointerMove(ev: PointerEvent) {
    if (!visualizerEnabled || !visualizerSequence) return;
    const p = visPoint(ev);
    if (!p) return;
    if (visDrag) {
      ev.preventDefault();
      const dx = p.nx - visDrag.startX;
      const dy = p.ny - visDrag.startY;
      const next = visDrag.mode === 'move'
        ? moveVisualizerRect(visDrag.rect, dx, dy)
        : resizeVisualizerRect(visDrag.rect, visDrag.mode, dx, dy);
      onVisualizerRectChange?.({ x: next.x, y: next.y, w: next.w, h: next.h });
      return;
    }
    const r = visOptions.rect;
    const handle = visualizerResizeHandleAt(r, p.nx, p.ny, 0.035) as string | null;
    visHover = handle ?? (p.nx >= r.x && p.nx <= r.x + r.w && p.ny >= r.y && p.ny <= r.y + r.h ? 'move' : null);
  }

  function handleVisPointerUp(ev: PointerEvent) {
    if (!visDrag) return;
    visDrag = null;
    try {
      (ev.currentTarget as HTMLCanvasElement).releasePointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  }

  function visCursor(): string {
    const mode = visDrag?.mode ?? visHover;
    if (mode === 'move') return visDrag ? 'grabbing' : 'grab';
    if (mode === 'nw' || mode === 'se') return 'nwse-resize';
    if (mode === 'ne' || mode === 'sw') return 'nesw-resize';
    if (mode === 'n' || mode === 's') return 'ns-resize';
    if (mode === 'e' || mode === 'w') return 'ew-resize';
    return 'default';
  }
</script>

<section class="panel viewer-panel" data-testid="viewer-panel">
  <div class="viewer-topbar">
    <div class="spec-badges">
      <span class="badge strong">{seq.width}×{seq.height} ({seq.aspect_ratio})</span>
      {#if seq.kind === 'shorts'}
        <span class="badge shorts">{tr('9:16 세로 쇼츠', '9:16 Vertical Shorts', '9:16 縦型ショート')}</span>
      {/if}
      <span class="badge">{fpsToFloat(fps).toFixed(fps.den === 1 ? 0 : 2)} fps</span>
      <span class="badge tc">F:{String(playheadFrame).padStart(5, '0')} · {formatTimecode(playheadFrame, fps)}</span>
      {#if viewState.in_point !== null || viewState.out_point !== null}
        <span class="badge io" data-testid="viewer-io-badge">
          I:{viewState.in_point ? viewState.in_point.num : '-'} / O:{viewState.out_point ? viewState.out_point.num : '-'}
        </span>
      {/if}
      {#if viewState.range_selection}
        <span class="badge io" data-testid="viewer-range-badge">
          {tr(`구간 F:${viewState.range_selection.start.num}–${viewState.range_selection.end.num}`, `Range F:${viewState.range_selection.start.num}–${viewState.range_selection.end.num}`, `区間 F:${viewState.range_selection.start.num}–${viewState.range_selection.end.num}`)}
        </span>
      {/if}
    </div>

    <div class="window-controls">
      <div class="preview-split-controls" data-testid="preview-split-controls">
        <button
          type="button"
          class="btn icon-only split-toggle"
          class:active={splitActive}
          aria-pressed={splitActive}
          aria-label={tr('전후 비교 분할', 'Before/After Split', 'ビフォー/アフター比較分割')}
          data-testid="preview-split-toggle"
          title={tr(`전후 비교 분할 (Shift+\\) · ${splitSummary()}`, `Before/After Split (Shift+\\) · ${splitSummary()}`, `ビフォー/アフター比較分割 (Shift+\\) · ${splitSummary()}`)}
          onclick={() => onTogglePreviewSplit?.(splitActive ? previewSplit.mode : 'left_right')}
        >
          <EditorIcon name="compare" size={15} />
        </button>
        {#if splitActive}
          <div class="split-mode-group" role="group" aria-label={tr('전후 비교 분할 방향', 'Before/After split direction', 'ビフォー/アフター比較分割の方向')}>
            <button
              type="button"
              class="split-mode-btn icon-only"
              class:active={previewSplit.mode === 'left_right'}
              aria-pressed={previewSplit.mode === 'left_right'}
              aria-label={tr('좌우 분할', 'Left/Right split', '左右分割')}
              title={tr('좌우 분할', 'Left/Right split', '左右分割')}
              data-testid="preview-split-mode-left_right"
              onclick={() => onPreviewSplitModeChange?.('left_right')}
            >
              <EditorIcon name="split-columns" size={14} />
            </button>
            <button
              type="button"
              class="split-mode-btn icon-only"
              class:active={previewSplit.mode === 'top_bottom'}
              aria-pressed={previewSplit.mode === 'top_bottom'}
              aria-label={tr('상하 분할', 'Top/Bottom split', '上下分割')}
              title={tr('상하 분할', 'Top/Bottom split', '上下分割')}
              data-testid="preview-split-mode-top_bottom"
              onclick={() => onPreviewSplitModeChange?.('top_bottom')}
            >
              <EditorIcon name="split-rows" size={14} />
            </button>
          </div>
        {/if}
      </div>
      <div class="aspect-menu-wrap">
        <button
          type="button"
          class="btn icon-only aspect-trigger"
          data-testid="aspect-popup-trigger"
          aria-haspopup="menu"
          aria-expanded={aspectPopupOpen}
          aria-label={tr(`화면 비율 ${seq.aspect_ratio} (${seq.width}×${seq.height})`, `Aspect ratio ${seq.aspect_ratio} (${seq.width}×${seq.height})`, `画面比率 ${seq.aspect_ratio} (${seq.width}×${seq.height})`)}
          title={tr(`화면 비율 · ${seq.aspect_ratio} (${seq.width}×${seq.height})`, `Aspect ratio · ${seq.aspect_ratio} (${seq.width}×${seq.height})`, `画面比率 · ${seq.aspect_ratio} (${seq.width}×${seq.height})`)}
          disabled={aspectBusy}
          onclick={() => (aspectPopupOpen = !aspectPopupOpen)}
        >
          <span class="aspect-glyph" aria-hidden="true">{aspectPopup?.triggerIcon ?? aspectTriggerGlyph}</span>
        </button>
        {#if aspectPopup}
          <div class="aspect-popup" role="menu" data-testid="aspect-popup" aria-label={aspectPopup.title}>
            <div class="aspect-popup-head">
              <strong>{aspectPopup.title}</strong>
              <span data-testid="aspect-popup-subtitle">{aspectPopup.subtitle}</span>
            </div>
            <div class="aspect-popup-grid">
              {#each aspectPopup.items as item (item.id)}
                <button
                  type="button"
                  role="menuitemradio"
                  class="aspect-item"
                  class:selected={item.selected}
                  aria-checked={item.selected}
                  data-aria-pressed={item.ariaPressed}
                  data-testid={item.testId}
                  data-aspect-id={item.id}
                  disabled={aspectBusy}
                  onclick={() => void chooseAspect(item.id)}
                >
                  <span class="aspect-item-glyph" aria-hidden="true">{item.glyph}</span>
                  <span>{item.label}</span>
                </button>
              {/each}
            </div>
            <div class="aspect-preview-frame" data-testid="aspect-popup-preview-frame" style:aspect-ratio={aspectPopup.frame.cssAspectRatio}>
              <span>{aspectPopup.frame.width}×{aspectPopup.frame.height}</span>
            </div>
          </div>
        {/if}
      </div>
      <button
        type="button"
        class="btn icon-only"
        data-testid="preview-surface-toggle"
        aria-label={detachedVisible ? tr('앱 일체형 미리보기로 전환', 'Switch to embedded preview', 'アプリ内蔵プレビューに切り替え') : tr('분리 미리보기 창으로 보기', 'Open in detached preview window', '分離プレビューウィンドウで表示')}
        title={detachedVisible ? tr('앱 일체형 미리보기로 전환', 'Switch to embedded preview', 'アプリ内蔵プレビューに切り替え') : tr('분리 미리보기 창으로 보기', 'Open in detached preview window', '分離プレビューウィンドウで表示')}
        onclick={onToggleDetached}
      >
        <EditorIcon name="detach" size={15} />
      </button>
      <button
        type="button"
        class="btn icon-only"
        aria-label={tr('주 창 포커스', 'Focus main window', 'メインウィンドウにフォーカス')}
        title={tr('주 창 포커스', 'Focus main window', 'メインウィンドウにフォーカス')}
        onclick={onFocusMain}
      >
        <EditorIcon name="focus" size={15} />
      </button>
    </div>
  </div>

  <!-- Fixed A/B Read-Only Comparison Bar (OPEN-R12-1 / Ctrl+1/2/3) -->
  <div class="ab-bar" data-testid="ab-comparison-bar">
    <div class="ab-buttons">
      {#each branchSlots as slot (slot.slot)}
        {@const slotDisabled = isDisabledPreviewSlot(slot)}
        <button
          type="button"
          class="ab-btn"
          class:active={!slotDisabled && (viewState.preview_branch_id ?? null) === slot.branch_id}
          disabled={slotDisabled}
          title={slotDisabled ? tr('SingleSolution: 대체 후보 B가 없습니다', 'SingleSolution: no alternative candidate B', 'SingleSolution: 代替候補 B がありません') : `Ctrl+${slot.slot} · ${slot.label}`}
          aria-label={`Ctrl+${slot.slot} · ${slot.label}`}
          onclick={() => {
            if (!slotDisabled) onSelectBranch(slot.branch_id);
          }}
        >
          {slot.slot === 1 ? tr('원안', 'Original', '原案') : tr(`후보 ${slot.slot === 2 ? 'A' : 'B'}`, `Candidate ${slot.slot === 2 ? 'A' : 'B'}`, `候補 ${slot.slot === 2 ? 'A' : 'B'}`)}
        </button>
      {/each}
    </div>
    <span
      class="ab-badge"
      class:warn={Boolean(previewWarning)}
      data-testid="preview-readonly-notice"
      data-current-rev={project.current_rev}
      data-readonly-notice={tr(`읽기 전용 · rev ${project.current_rev} 유지`, `Read-only · keeping rev ${project.current_rev}`, `読み取り専用 · rev ${project.current_rev} を維持`)}
      title={previewNotice}
    >
      {previewWarning ? previewWarning : tr('읽기 전용 미리보기', 'Read-only preview', '読み取り専用プレビュー')}
    </span>
  </div>

  <div
    class="stage-box"
    data-testid="preview-stage"
    data-surface-mode={surfaceMode}
    data-project-aspect={seq.aspect_ratio}
    data-project-width={seq.width}
    data-project-height={seq.height}
    data-preview-split-mode={previewSplit.mode}
    data-preview-split-ratio={previewSplit.ratio}
  >
    {#if surfaceMode === 'detached' && detachedVisible}
      <div class="detached-active-card">
        <div class="detached-title">
          {hostOs === 'macos' ? tr('분리 Metal 미리보기 창 활성', 'Detached Metal preview window active', '分離 Metal プレビューウィンドウが有効') : tr('분리 미리보기 창 활성', 'Detached preview window active', '分離プレビューウィンドウが有効')}
        </div>
        <div class="detached-sub">
          {tr(`${previewBackend} 실창에서 ${seq.width}×${seq.height} 캔버스를 출력 중입니다. (Esc: 주 창 포커스 복귀)`, `${previewBackend} is rendering the ${seq.width}×${seq.height} canvas. (Esc: return focus to main window)`, `${previewBackend} で ${seq.width}×${seq.height} キャンバスを出力中です。(Esc: メインウィンドウにフォーカスを戻す)`)}
        </div>
        <div class="hud-metrics">
          <span>decode: <strong>{decodeMs.toFixed(2)}ms</strong></span>
          <span>present: <strong>{presentMs.toFixed(2)}ms</strong></span>
          <span>av_drift: <strong>{avDriftMs.toFixed(2)}ms</strong></span>
          <span>cache: <strong>{scrubCacheEnabled ? (cacheHit ? 'LRU HIT' : 'MISS->CACHE') : 'UNCACHED'}</strong></span>
        </div>
      </div>
    {:else}
      <div class="embedded-stage" bind:this={stageEl}>
        <div
          class="preview-layers"
          bind:this={splitLayersEl}
          data-active-slot={activeSlot}
          data-preview-aspect={seq.aspect_ratio}
          data-testid="preview-content-rect"
          data-content-width={previewContentRect.width}
          data-content-height={previewContentRect.height}
          style:--frame-aspect={`${seq.width} / ${seq.height}`}
          style:width={previewContentRect.width ? `${previewContentRect.width}px` : '100%'}
          style:height={previewContentRect.height ? `${previewContentRect.height}px` : '100%'}
        >
          {#each previewLayers as layer (layer.slot)}
            <img
              src={layer.url}
              alt={tr('미리보기 프레임', 'Preview frame', 'プレビューフレーム')}
              class="embedded-img"
              class:vertical-916={seq.height > seq.width}
              class:layer-active={layer.slot === activeSlot}
              class:layer-preload={layer.slot !== activeSlot}
              class:layer-error={layer.slot === activeSlot && previewStatus === 'error'}
              data-testid={`preview-frame-img-${layer.slot}`}
              data-frame-aspect={seq.aspect_ratio}
              decoding="async"
              onload={(e) => handlePreviewLayerLoad(layer.slot, layer.url, e.currentTarget as HTMLImageElement)}
              onerror={() => handlePreviewLayerError(layer.slot, layer.url)}
            />
          {/each}
          {#if visualizerEnabled && visualizerSequence}
            <canvas
              bind:this={visCanvas}
              class="visualizer-canvas"
              class:dragging={Boolean(visDrag)}
              style:cursor={visCursor()}
              data-testid="visualizer-overlay"
              data-rect-x={visOptions.rect.x}
              data-rect-y={visOptions.rect.y}
              data-rect-w={visOptions.rect.w}
              data-rect-h={visOptions.rect.h}
              data-style={visOptions.style}
              data-frame={playheadFrame}
              aria-label={tr('사운드 비주얼라이저 미리보기 (드래그로 이동, 모서리로 크기 조절)', 'Sound visualizer preview (drag to move, corners to resize)', 'サウンドビジュアライザープレビュー（ドラッグで移動、角でサイズ調整）')}
              onpointerdown={handleVisPointerDown}
              onpointermove={handleVisPointerMove}
              onpointerup={handleVisPointerUp}
              onpointercancel={handleVisPointerUp}
              onpointerleave={() => {
                if (!visDrag) visHover = null;
              }}
            ></canvas>
            <span
              class="visualizer-output-badge"
              class:included={Boolean(activeVisualizerClip)}
              data-testid="visualizer-output-badge"
              data-included={activeVisualizerClip ? 'true' : 'false'}
            >{activeVisualizerClip ? tr('출력 포함', 'Included in output', '出力に含む') : tr('미리보기 전용', 'Preview only', 'プレビュー専用')}</span>
          {/if}
          {#if safeAreaGuideGeometry}
            <div
              class="safe-area-guide-overlay"
              data-testid="safe-area-guide-overlay"
              data-visible-layers={safeAreaGuideGeometry.visibleLayers.join(',')}
              data-preview-only="true"
              aria-hidden="true"
            >
              <span class="preview-only-badge" data-testid="safe-area-guide-preview-only">{tr('가이드 · 프리뷰 전용', 'Guides · Preview only', 'ガイド · プレビュー専用')}</span>
              {#each safeAreaGuideGeometry.visibleRects as rect (rect.id)}
                <div
                  class="safe-guide-rect"
                  data-testid={`safe-guide-${rect.id}`}
                  style={`left:${(rect.x / safeAreaGuideGeometry.canvas.width) * 100}%;top:${(rect.y / safeAreaGuideGeometry.canvas.height) * 100}%;width:${(rect.width / safeAreaGuideGeometry.canvas.width) * 100}%;height:${(rect.height / safeAreaGuideGeometry.canvas.height) * 100}%`}
                ></div>
              {/each}
              {#each safeAreaGuideGeometry.visibleLines as line (line.id)}
                {#if line.orientation === 'vertical'}
                  <div
                    class="safe-guide-line vertical"
                    data-testid={`safe-guide-${line.id}`}
                    style={`left:${(line.x1 / safeAreaGuideGeometry.canvas.width) * 100}%`}
                  ></div>
                {:else}
                  <div
                    class="safe-guide-line horizontal"
                    data-testid={`safe-guide-${line.id}`}
                    style={`top:${(line.y1 / safeAreaGuideGeometry.canvas.height) * 100}%`}
                  ></div>
                {/if}
              {/each}
            </div>
          {/if}
          {#if titlePlateOverlayUrl}
            <img
              src={titlePlateOverlayUrl}
              alt={tr('타이틀 실시간 미리보기', 'Live title preview', 'タイトルのリアルタイムプレビュー')}
              class="titleplate-viewer-overlay"
              data-testid="titleplate-viewer-overlay"
              data-frame={titlePlateStore.previewFrame}
              data-preview-font={titlePlateStore.previewFont?.id ?? ''}
              data-preview-font-sha={titlePlateStore.previewFont?.sha256 ?? ''}
              decoding="async"
            />
          {/if}
          {#if titlePlateEditing}
            <div
              class="titleplate-safe-zone"
              data-testid="titleplate-safe-zone-15"
              aria-label={tr('타이틀 세이프존 15%', 'Title safe zone 15%', 'タイトルセーフゾーン 15%')}
              style={`left:${titleSafeZoneRect.left}px;top:${titleSafeZoneRect.top}px;width:${titleSafeZoneRect.width}px;height:${titleSafeZoneRect.height}px;`}
            >
              <span class="titleplate-safe-label">{tr('타이틀 세이프존 15%', 'Title safe zone 15%', 'タイトルセーフゾーン 15%')}</span>
            </div>
          {/if}
          {#if splitActive}
            <div
              class="split-overlay"
              class:lr={previewSplit.mode === 'left_right'}
              class:tb={previewSplit.mode === 'top_bottom'}
              bind:this={splitOverlayEl}
              style={`left:${splitContentRect.left}px;top:${splitContentRect.top}px;width:${splitContentRect.width}px;height:${splitContentRect.height}px;`}
              data-testid="preview-split-overlay"
              data-mode={previewSplit.mode}
              data-ratio={previewSplit.ratio}
            >
              <span class="split-label before" data-testid="preview-split-label-before">{tr('적용 전', 'Before', '適用前')}</span>
              <span class="split-label after" data-testid="preview-split-label-after">{tr('적용 후', 'After', '適用後')}</span>
              <div
                class="split-divider"
                class:vertical={previewSplit.mode === 'left_right'}
                class:horizontal={previewSplit.mode === 'top_bottom'}
                class:dragging={splitDragging}
                style={previewSplit.mode === 'left_right'
                  ? `left:${splitDividerPct}%`
                  : `top:${splitDividerPct}%`}
                data-testid="preview-split-divider"
                role="slider"
                tabindex="0"
                aria-label={tr(`전후 비교 분할선 (${previewSplit.mode === 'left_right' ? '좌우' : '상하'})`, `Before/After split divider (${previewSplit.mode === 'left_right' ? 'left/right' : 'top/bottom'})`, `ビフォー/アフター比較分割線（${previewSplit.mode === 'left_right' ? '左右' : '上下'}）`)}
                aria-valuemin={5}
                aria-valuemax={95}
                aria-valuenow={Math.round(previewSplit.ratio * 100)}
                aria-valuetext={splitSummary()}
                onpointerdown={handleSplitPointerDown}
                onpointermove={handleSplitPointerMove}
                onpointerup={handleSplitPointerUp}
                onpointercancel={handleSplitPointerUp}
                onkeydown={(ev) => {
                  if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') {
                    ev.preventDefault();
                    nudgeSplitRatio(-0.05);
                  } else if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') {
                    ev.preventDefault();
                    nudgeSplitRatio(0.05);
                  }
                }}
              ></div>
            </div>
          {/if}
        </div>
        {#if previewStatus === 'loading' && !previewHasFrame}
          <div class="preview-state" data-testid="preview-loading" role="status">
            {tr('미리보기 불러오는 중…', 'Loading preview…', 'プレビューを読み込み中…')}
          </div>
        {:else if previewStatus === 'error'}
          <div class="preview-state error" data-testid="preview-error" role="alert">
            <span>{tr('미리보기를 불러오지 못했습니다', "Couldn't load the preview", 'プレビューを読み込めませんでした')}</span>
            <button
              type="button"
              class="btn retry-btn"
              data-testid="preview-retry-btn"
              onclick={retryPreview}
            >{tr('다시 시도', 'Retry', '再試行')}</button>
          </div>
        {:else if previewStatus === 'ready' && previewHasFrame && !previewFrameHasVisual}
          <div class="preview-state gap" data-testid="preview-gap" role="status">
            {tr(`빈 프레임 · F:${previewUrlFrame} (클립 없음)`, `Empty frame · F:${previewUrlFrame} (no clip)`, `空のフレーム · F:${previewUrlFrame}（クリップなし）`)}
          </div>
        {/if}
        {#if previewFrame !== null}
          <span
            class="drag-preview-badge"
            class:hover={previewFrameKind === 'hover'}
            data-testid="drag-preview-badge"
            data-preview-kind={previewFrameKind ?? 'drag'}
          >{previewFrameKind === 'hover' ? tr('호버 스크럽', 'Hover scrub', 'ホバースクラブ') : tr('드래그 미리보기', 'Drag preview', 'ドラッグプレビュー')} · {previewFrameValue}f</span>
        {/if}
      </div>
    {/if}
  </div>

  <div class="transport-bar">
    <div class="transport-btns" role="group" aria-label={tr('재생 및 구간 설정', 'Playback and range settings', '再生と区間設定')}>
      {#snippet transportBtn(icon: EditorIconName, actionId: ActionId, fallback: string, handler: () => void, opts: { primary?: boolean; playing?: boolean; text?: string } = {})}
        <button
          type="button"
          class="btn icon-btn"
          class:primary={opts.primary}
          class:playing={opts.playing}
          aria-label={tip(actionId, fallback)}
          data-tip={tip(actionId, fallback)}
          data-testid={actionId === 'ACT-01' ? 'transport-play-btn' : `transport-${actionId}`}
          data-play-icon={actionId === 'ACT-01' ? (isPlaying ? 'pause' : 'play') : undefined}
          data-playing={actionId === 'ACT-01' ? String(isPlaying) : undefined}
          onclick={handler}
        >
          <EditorIcon name={icon} size={opts.primary ? 20 : 18} />
          {#if opts.text}<span class="icon-btn-text">{opts.text}</span>{/if}
        </button>
      {/snippet}
      <span class="transport-group">
        {@render transportBtn('prev-cut', 'ACT-07', tr('이전 편집점', 'Previous edit point', '前の編集点'), () => onTransport('prev_cut'))}
        {@render transportBtn('step-prev', 'ACT-05', tr('이전 한 프레임', 'Previous frame', '前の1フレーム'), () => onTransport('step_prev'))}
      </span>
      <span class="transport-group">
        {@render transportBtn('reverse', 'ACT-02', tr('역재생', 'Play backward', '逆再生'), () => onTransport('j_reverse'), { playing: isPlaying && playbackRate < 0 })}
        {@render transportBtn('stop', 'ACT-03', tr('정지', 'Stop', '停止'), () => onTransport('k_stop'))}
        {@render transportBtn(isPlaying ? 'pause' : 'play', 'ACT-01', isPlaying ? tr('일시정지', 'Pause', '一時停止') : tr('재생', 'Play', '再生'), () => onTransport('toggle_play'), { primary: true })}
        {@render transportBtn('forward', 'ACT-04', tr('정방향 재생', 'Play forward', '順再生'), () => onTransport('l_forward'), { playing: isPlaying && playbackRate > 0 })}
      </span>
      <span class="transport-group">
        {@render transportBtn('step-next', 'ACT-06', tr('다음 한 프레임', 'Next frame', '次の1フレーム'), () => onTransport('step_next'))}
        {@render transportBtn('next-cut', 'ACT-08', tr('다음 편집점', 'Next edit point', '次の編集点'), () => onTransport('next_cut'))}
      </span>
      <span class="transport-group">
        {@render transportBtn('set-in', 'ACT-09', tr('시작점 지정', 'Set in point', 'イン点を設定'), onSetIn, { text: 'In' })}
        {@render transportBtn('set-out', 'ACT-10', tr('끝점 지정', 'Set out point', 'アウト点を設定'), onSetOut, { text: 'Out' })}
      </span>
    </div>

    <div class="overlay-toggles" data-testid="preview-overlay-toggles">
      <button
        type="button"
        class="overlay-toggle icon-only"
        class:active={showSafeArea}
        aria-pressed={showSafeArea}
        aria-label={tr('90% 안전영역 가이드 (프리뷰 전용)', '90% safe area guide (preview only)', '90% セーフエリアガイド（プレビュー専用）')}
        title={tr('90% 안전영역 가이드 (프리뷰 전용)', '90% safe area guide (preview only)', '90% セーフエリアガイド（プレビュー専用）')}
        data-testid="preview-overlay-safe"
        onclick={() => onToggleOverlay('safe')}
      >
        <EditorIcon name="safe-area" size={14} />
      </button>
      <button
        type="button"
        class="overlay-toggle icon-only"
        class:active={showTimecode}
        aria-pressed={showTimecode}
        aria-label={tr('타임코드 오버레이', 'Timecode overlay', 'タイムコードオーバーレイ')}
        title={tr('타임코드 오버레이', 'Timecode overlay', 'タイムコードオーバーレイ')}
        data-testid="preview-overlay-tc"
        onclick={() => onToggleOverlay('tc')}
      >
        <EditorIcon name="timecode" size={14} />
      </button>
      <button
        type="button"
        class="overlay-toggle icon-only"
        class:active={showSubtitles}
        aria-pressed={showSubtitles}
        aria-label={tr('자막 오버레이', 'Subtitle overlay', '字幕オーバーレイ')}
        title={tr('자막 오버레이', 'Subtitle overlay', '字幕オーバーレイ')}
        data-testid="preview-overlay-sub"
        onclick={() => onToggleOverlay('sub')}
      >
        <EditorIcon name="subtitle" size={14} />
      </button>
      <button
        type="button"
        class="overlay-toggle icon-only"
        class:active={visualizerEnabled}
        aria-pressed={visualizerEnabled}
        aria-label={tr(`사운드 비주얼라이저 오버레이 (${activeVisualizerClip ? '출력 포함' : '미리보기 전용'})`, `Sound visualizer overlay (${activeVisualizerClip ? 'Included in output' : 'Preview only'})`, `サウンドビジュアライザーオーバーレイ（${activeVisualizerClip ? '出力に含む' : 'プレビュー専用'}）`)}
        title={tr(`사운드 비주얼라이저 오버레이 (${activeVisualizerClip ? '출력 포함' : '미리보기 전용'})`, `Sound visualizer overlay (${activeVisualizerClip ? 'Included in output' : 'Preview only'})`, `サウンドビジュアライザーオーバーレイ（${activeVisualizerClip ? '出力に含む' : 'プレビュー専用'}）`)}
        data-testid="preview-overlay-visualizer"
        onclick={() => onToggleVisualizer?.()}
      >
        <EditorIcon name="visualizer" size={14} />
      </button>
      {#each safeAreaGuideButtons as btn (btn.id)}
        <button
          type="button"
          class="guide-toggle"
          class:active={btn.active}
          aria-pressed={btn.ariaPressed}
          data-testid={`safe-area-layer-${btn.layer}`}
          title={tr(`${safeGuideLabel(btn)} (프리뷰 전용)`, `${safeGuideLabel(btn)} (preview only)`, `${safeGuideLabel(btn)}（プレビュー専用）`)}
          onclick={() => onToggleSafeAreaGuideLayer?.(btn.layer)}
        >
          {safeGuideShortLabel(btn)}
        </button>
      {/each}
    </div>
  </div>
</section>

<style>
  .viewer-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    background: var(--mc-neutral-900, #101317);
    min-height: 0;
  }
  .viewer-topbar,
  .ab-bar,
  .transport-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .spec-badges,
  .ab-buttons,
  .transport-btns,
  .window-controls {
    display: flex;
    gap: 5px;
    align-items: center;
    flex-wrap: wrap;
  }
  .badge {
    font-size: 11px;
    padding: 2px 7px;
    border-radius: 5px;
    background: var(--mc-neutral-800, #1b2027);
    border: 1px solid var(--mc-border, #2e3641);
    color: var(--mc-text, #e9edf2);
  }
  .badge.tc {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: var(--mc-text-muted, #9aa5b1);
  }
  .ab-bar {
    background: var(--mc-neutral-850, #15191e);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 4px 8px;
  }
  .ab-btn {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 3px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .ab-btn.active {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .ab-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .ab-badge {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    border: 1px solid var(--mc-border-strong, #3d4856);
  }
  .ab-badge.warn {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
  }
  .stage-box {
    flex: 1;
    min-height: 150px;
    background: #090c12;
    border: 1px solid #232d40;
    border-radius: 8px;
    display: grid;
    place-items: center;
    overflow: hidden;
    padding: 4px;
  }
  .embedded-stage {
    position: relative;
  }
  .preview-state {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    display: inline-flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 24px);
    padding: 6px 10px;
    border-radius: 6px;
    background: rgba(10, 12, 15, 0.78);
    border: 1px solid var(--mc-border, #2e3641);
    color: var(--mc-text-muted, #9aa5b1);
    font-size: 11px;
    text-align: center;
    z-index: 2;
  }
  .preview-state.error {
    color: #fecaca;
    border-color: rgba(239, 107, 107, 0.55);
  }
  .preview-state.gap {
    color: #cbd5e1;
    background: rgba(10, 12, 15, 0.62);
  }
  .preview-state .retry-btn {
    flex: none;
    padding: 3px 7px;
    font-size: 10.5px;
  }
  .drag-preview-badge {
    position: absolute;
    left: 8px;
    bottom: 8px;
    background: rgba(242, 163, 60, 0.92);
    color: var(--mc-neutral-950, #0a0c0f);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 5px;
    padding: 2px 7px;
    font-size: 10px;
    font-weight: 700;
    pointer-events: none;
  }
  .drag-preview-badge.hover {
    background: rgba(34, 211, 238, 0.92);
    border-color: #22d3ee;
  }
  .detached-active-card {
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 6px;
    color: #cbd5e1;
  }
  .detached-title {
    font-size: 14px;
    font-weight: 700;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .detached-sub {
    font-size: 12px;
    color: #94a3b8;
  }
  .hud-metrics {
    display: flex;
    gap: 12px;
    justify-content: center;
    flex-wrap: wrap;
    font-size: 11px;
    color: #94a3b8;
    margin-top: 4px;
  }
  .embedded-stage {
    width: 100%;
    height: 100%;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .preview-layers {
    position: relative;
    flex: none;
    min-width: 0;
    min-height: 0;
    display: grid;
    place-items: center;
    overflow: hidden;
    border-radius: 4px;
  }
  .preview-layers .embedded-img {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .visualizer-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 1;
    touch-action: none;
    border-radius: 4px;
  }
  .safe-area-guide-overlay {
    position: absolute;
    inset: 0;
    z-index: 2;
    pointer-events: none;
    overflow: hidden;
  }
  .preview-only-badge {
    position: absolute;
    left: 4px;
    bottom: 4px;
    z-index: 5;
    padding: 1px 5px;
    border-radius: 3px;
    background: rgba(15, 23, 42, 0.78);
    border: 1px solid rgba(242, 163, 60, 0.55);
    color: #ffd08a;
    font-size: 9px;
    line-height: 1.3;
    white-space: nowrap;
  }
  .visualizer-output-badge {
    position: absolute;
    right: 4px;
    top: 4px;
    z-index: 5;
    padding: 1px 5px;
    border-radius: 3px;
    background: rgba(15, 23, 42, 0.78);
    border: 1px solid rgba(148, 163, 184, 0.55);
    color: #cbd5e1;
    font-size: 9px;
    line-height: 1.3;
    white-space: nowrap;
    pointer-events: none;
  }
  .visualizer-output-badge.included {
    border-color: rgba(34, 211, 238, 0.7);
    color: #a5f3fc;
  }
  .safe-guide-rect {
    position: absolute;
    border: 1px dashed rgba(242, 163, 60, 0.78);
    box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.28);
  }
  .safe-guide-line {
    position: absolute;
    background: rgba(34, 211, 238, 0.72);
  }
  .safe-guide-line.vertical {
    top: 0;
    bottom: 0;
    width: 1px;
  }
  .safe-guide-line.horizontal {
    left: 0;
    right: 0;
    height: 1px;
  }
  .titleplate-viewer-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    z-index: 3;
    pointer-events: none;
  }
  .titleplate-safe-zone {
    position: absolute;
    z-index: 4;
    pointer-events: none;
    border: 1px dashed rgba(242, 163, 60, 0.9);
    box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.25);
    border-radius: 2px;
  }
  .titleplate-safe-label {
    position: absolute;
    left: 4px;
    top: 4px;
    padding: 1px 5px;
    border-radius: 3px;
    background: rgba(15, 23, 42, 0.72);
    color: #ffd08a;
    font-size: 9px;
    line-height: 1.3;
    white-space: nowrap;
  }
  .guide-toggle {
    border: 1px solid var(--mc-border, #2e3641);
    background: transparent;
    color: var(--mc-text-muted, #9aa5b1);
    border-radius: 4px;
    padding: 1px 5px;
    font-size: 10px;
    cursor: pointer;
  }
  .guide-toggle.active {
    border-color: rgba(242, 163, 60, 0.85);
    color: var(--mc-text, #e9edf2);
    background: rgba(242, 163, 60, 0.16);
  }
  .visualizer-canvas.dragging {
    outline: 1px solid rgba(242, 163, 60, 0.7);
  }
  .aspect-menu-wrap { position: relative; }
  .aspect-glyph { font-size: 17px; line-height: 1; color: var(--mc-tungsten-amber, #f2a33c); }
  .aspect-popup {
    position: absolute;
    right: 0;
    top: calc(100% + 6px);
    z-index: 40;
    width: 252px;
    padding: 10px;
    display: grid;
    gap: 8px;
    background: var(--mc-neutral-900, #101317);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: 8px;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
  }
  .aspect-popup-head { display: grid; gap: 2px; font-size: 11px; color: var(--mc-text-muted, #9aa5b1); }
  .aspect-popup-head strong { color: var(--mc-text, #e9edf2); font-size: 12px; }
  .aspect-popup-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .aspect-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 7px;
    font-size: 11px;
    color: var(--mc-text, #e9edf2);
    background: var(--mc-neutral-800, #1b2027);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: 6px;
    cursor: pointer;
    text-align: left;
  }
  .aspect-item.selected {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .aspect-item-glyph { font-size: 14px; line-height: 1; }
  .aspect-preview-frame {
    width: 100%;
    max-height: 84px;
    margin: 0 auto;
    border: 1px solid var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    border-radius: 4px;
    background: #05070b;
    display: grid;
    place-items: center;
    font-size: 10px;
    color: var(--mc-text-muted, #9aa5b1);
    overflow: hidden;
  }
  .embedded-img {
    grid-area: 1 / 1;
    max-width: 100%;
    max-height: 100%;
    min-width: 0;
    min-height: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    border-radius: 4px;
    color: transparent;
    font-size: 0;
  }
  .embedded-img.layer-active {
    opacity: 1;
    visibility: visible;
    z-index: 1;
    background: #05070b;
  }
  .embedded-img.layer-preload {
    /* Keep the incoming frame painted underneath the active one so the swap
       is already composited on the very next frame (no blank paint). */
    opacity: 1;
    visibility: visible;
    z-index: 0;
  }
  .embedded-img.layer-error {
    visibility: hidden;
  }
  .embedded-img.vertical-916 {
    max-height: 360px;
    aspect-ratio: 9 / 16;
  }
  .badge.shorts {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .btn {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 4px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .btn.icon-only {
    min-width: 28px;
    min-height: 28px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .btn.primary {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .btn.playing {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .preview-split-controls {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .btn.split-toggle {
    white-space: nowrap;
  }
  .btn.split-toggle.active {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .split-mode-group {
    display: inline-flex;
    gap: 2px;
  }
  .split-mode-btn {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: 5px;
    padding: 2px 6px;
    font-size: 10px;
    cursor: pointer;
  }
  .split-mode-btn.icon-only,
  .overlay-toggle.icon-only {
    width: 24px;
    height: 24px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .overlay-toggle {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: 5px;
    cursor: pointer;
  }
  .overlay-toggle.active {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .split-mode-btn.active {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .split-overlay {
    position: absolute;
    z-index: 3;
    pointer-events: none;
  }
  .split-label {
    position: absolute;
    padding: 2px 7px;
    border-radius: 5px;
    background: rgba(10, 12, 15, 0.78);
    border: 1px solid rgba(242, 163, 60, 0.55);
    color: var(--mc-tungsten-amber, #f2a33c);
    font-size: 10px;
    font-weight: 700;
    pointer-events: none;
  }
  .split-overlay.lr .split-label.before { left: 8px; top: 8px; }
  .split-overlay.lr .split-label.after { right: 8px; top: 8px; }
  .split-overlay.tb .split-label.before { left: 8px; top: 8px; }
  .split-overlay.tb .split-label.after { left: 8px; bottom: 8px; }
  .split-divider {
    position: absolute;
    pointer-events: auto;
    touch-action: none;
    background: transparent;
  }
  .split-divider.vertical {
    top: 0;
    bottom: 0;
    width: 16px;
    margin-left: -8px;
    cursor: ew-resize;
  }
  .split-divider.horizontal {
    left: 0;
    right: 0;
    height: 16px;
    margin-top: -8px;
    cursor: ns-resize;
  }
  .split-divider::after {
    content: '';
    position: absolute;
    background: rgba(242, 163, 60, 0.85);
  }
  .split-divider.vertical::after {
    left: 50%;
    top: 0;
    bottom: 0;
    width: 2px;
    transform: translateX(-50%);
  }
  .split-divider.horizontal::after {
    top: 50%;
    left: 0;
    right: 0;
    height: 2px;
    transform: translateY(-50%);
  }
  .split-divider.dragging::after {
    background: #fff;
  }
  .split-divider:focus-visible {
    outline: 1px solid rgba(242, 163, 60, 0.9);
    outline-offset: -2px;
  }
  .btn.primary.playing {
    background: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .transport-btns {
    gap: 10px;
  }
  .transport-group {
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }
  .icon-btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-width: 32px;
    min-height: 32px;
    padding: 6px;
    border-radius: 7px;
  }
  .icon-btn.primary {
    min-width: 40px;
    min-height: 40px;
    border-radius: 999px;
  }
  .icon-btn:hover {
    background: var(--mc-neutral-700, #252c35);
  }
  .icon-btn:focus-visible {
    outline: 2px solid var(--mc-tungsten-amber, #f2a33c);
    outline-offset: 2px;
  }
  .icon-btn::after {
    content: attr(data-tip);
    position: absolute;
    bottom: calc(100% + 6px);
    left: 50%;
    transform: translateX(-50%);
    white-space: nowrap;
    background: #0b1220;
    color: #e2e8f0;
    border: 1px solid #334155;
    border-radius: 5px;
    padding: 3px 7px;
    font-size: 11px;
    pointer-events: none;
    opacity: 0;
    z-index: 20;
  }
  .icon-btn:hover::after,
  .icon-btn:focus-visible::after {
    opacity: 1;
  }
  .icon-btn-text {
    font-size: 10px;
    font-weight: 600;
  }
  @media (max-width: 1100px) {
    .viewer-panel {
      gap: 4px;
      padding: 5px;
    }
    .viewer-topbar,
    .ab-bar,
    .transport-bar {
      gap: 5px;
    }
    .stage-box {
      min-height: 84px;
      padding: 3px;
    }
    .transport-btns {
      gap: 6px;
    }
    .icon-btn {
      min-width: 28px;
      min-height: 28px;
      padding: 4px;
    }
    .icon-btn.primary {
      min-width: 34px;
      min-height: 34px;
    }
    .overlay-toggles {
      gap: 6px;
      font-size: 10px;
    }
  }
  @media (pointer: coarse) {
    .icon-btn {
      min-width: 44px;
      min-height: 44px;
    }
  }
  .overlay-toggles {
    display: flex;
    gap: 10px;
    font-size: 11px;
    color: #cbd5e1;
  }
</style>
