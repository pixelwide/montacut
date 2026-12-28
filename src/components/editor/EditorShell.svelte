<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import {
    applyReviewBundles,
    commitKeyboardIntent,
    commitManualCommand,
    commitPointerIntent,
    commitRedo,
    commitUndo,
    connectDetachedWs,
    controlPlayback,
    analyzeSoundAlign,
    fetchBootstrap,
    fetchProxyStatus,
    fetchReviewState,
    fetchWorkflowState,
    fetchWeddingState,
    importMediaDialog,
    importMediaFiles,
    editRange,
    editSelection,
    editAudioDetach,
    compareProjectSummaries,
    loadReviewPack,
    loadSpecimen,
    openProjectPath,
    postAutorunDone,
    postWorkflowAction,
    postWeddingAction,
    quitApplication,
    presentPreviewFrame,
    previewManualImpact,
    previewReviewDiff,
    recompareReview,
    rejectReviewBranch,
    renderVisualizerClip,
    relinkAsset,
    reopenProjectStore,
    runU08ChorusE2e,
    saveKeymapDoc,
    saveProjectSnapshot,
    setClipEffects,
    summarizeProject,
    selectPreviewBranch,
    sendViewIntent,
    setOverlapMode,
    sendWindowAction,
    setBundleDecision,
    solveReviewCandidates,
    toggleDetachedWindow,
  } from '../../lib/editor/api';
  import {
    buildExternalDropNotice,
    buildExternalDropPlacements,
    classifyExternalDropFiles,
    collectDropSnapTargets,
    resolveExternalDropTarget,
    type ExternalDropTarget,
  } from '../../lib/editor/externalDrop';
  import { buildPreviewSelQueryParam, isDisabledPreviewSlot } from '../../lib/editor/u10Review';
  import { hasRenderableClips } from '../../lib/editor/renderReadiness';
  import { assetRoleLabel, buildAssetDisplayNames, buildClipDisplayNames } from '../../lib/editor/mediaPreview';
  import { runUiLoad400_500, runUiParityAndUx20 } from '../../lib/editor/u07Runner';
  import {
    createImeGuardState,
    evaluateImeKeyGuard,
    onCompositionEnd,
    onCompositionStart,
  } from '../../lib/editor/imeGuard';
  import { detectHostOs, isQuitShortcut } from '../../lib/editor/hostPlatform';
  import { shouldDeferShortcutToInteractiveTarget } from '../../lib/editor/shortcutFocusGuard';
  import {
    createCustomKeymapDoc,
    matchAction,
    parseCustomKeymapDoc,
    resolveEffectiveKeymap,
  } from '../../lib/editor/keymap';
  import {
    PRESET_LABELS,
    type ActionId,
    type KeyBinding,
    type PresetId,
  } from '../../lib/editor/keymapPresets';
  import {
    computeZoomAnchorScroll,
    formatTimecode,
    makeRationalTime,
    resolveSplitClipIdAtPlayhead,
  } from '../../lib/editor/timelineMath';
  import {
    appliedAlignClipIds,
    buildAppliedAlignUndo,
    classifyAlignMoveException,
    classifyAlignMoveOutcome,
    formatAlignApplySummary,
    formatAlignUndoSummary,
    friendlyConflictMessage,
    type AlignMoveOutcome,
    type AlignPlan,
    type AlignUndoRecord,
  } from '../../lib/editor/audioAlign';
  import { buildSourceEditIntent } from '../../lib/editor/sourceEditIntents';
  import {
    PREVIEW_SPLIT_DEFAULTS,
    normalizePreviewSplit,
    previewSplitSummary,
    togglePreviewSplitMode,
    type PreviewSplitMode,
    type PreviewSplitSettings,
  } from '../../lib/editor/previewSplit';
  import {
    formatRangeLabel,
    rangeFromViewState,
    rangeToJson,
    type RangeFrames,
  } from '../../lib/editor/rangeSelection';
  import { defaultEffectRecipe, normalizeEffectRecipe } from '../../lib/editor/effectPlan';
  import type {
    BeatEditHttpResp,
    BootstrapResp,
    DiagnosticEnvelope,
    EditOutcomeResp,
    JsonMediaAsset,
    JsonTimeRange,
    ReviewApplyHttpResp,
    ReviewDiffResponse,
    ReviewStateDto,
    RangeClipboardClip,
    ProxyStatusResp,
    RangeEffectAssignment,
    ToolMode,
  } from '../../lib/editor/types';
  import CandidateReviewPanel from './CandidateReviewPanel.svelte';
  import ConflictModal from './ConflictModal.svelte';
  import ExportModal from './ExportModal.svelte';
  import HumanCheckDrawer from './HumanCheckDrawer.svelte';
  import InspectorPanel from './InspectorPanel.svelte';
  import KeymapSettingsModal from './KeymapSettingsModal.svelte';
  import ShortcutHelpOverlay from './ShortcutHelpOverlay.svelte';
  import StorageSettingsModal from './StorageSettingsModal.svelte';
  import ProxySettingsModal from './ProxySettingsModal.svelte';
  import { summarizeProxyIconStatus } from '../../modules/proxy-status-icon-ui.mjs';
  import AiLiveOverlay from './AiLiveOverlay.svelte';
  import MultiMouseOverlay from './MultiMouseOverlay.svelte';
  import {
    actionsFromApplied,
    buildMultiMouseApiOption,
    buildMultiMousePlan,
    classifyMultiMouseActions,
    expandMultiMouseActions,
    loadMultiMouseSettings,
    normalizeMultiMouseResponse,
    resolveMultiMouseRunWindow,
    saveMultiMouseSettings,
    shouldShowMultiMouse,
  } from '../../modules/multi-mouse-edit.mjs';
  import {
    analyzeForVisualizer,
    buildVisualizerRenderRequest,
    buildVisualizerSequence,
    loadVisualizerSettings,
    normalizeVisualizerOptions,
    saveVisualizerSettings,
  } from '../../modules/sound-visualizer.mjs';
  import {
    deserializeMarkerLayer,
    serializeMarkerLayer,
  } from '../../lib/editor/timelineMarkers.js';
  import {
    createSafeAreaGuideState,
    deserializeSafeAreaGuideState,
    serializeSafeAreaGuideState,
    setSafeAreaGuideCanvas,
    setSafeAreaGuideLayerVisible,
    setSafeAreaGuideLayersVisible,
    setSafeAreaGuideRatio,
    toggleSafeAreaGuideLayer,
  } from '../../modules/preview-safe-area-guide.mjs';
  import { pauseOtherMediaPreviews } from '../../lib/editor/mediaPreview';
  import {
    aspectStateFromProject,
    selectAspect,
  } from '../../modules/monta-aspect-ratio-icon-popup-ui-prep.mjs';
  import MediaBin from './MediaBin.svelte';
  import AudioAlignModal from './AudioAlignModal.svelte';
  import ProjectOpenDialog from './ProjectOpenDialog.svelte';
  import EditorStatusBar from './EditorStatusBar.svelte';
  import WorkflowRibbon from './WorkflowRibbon.svelte';
  import WorkflowBoard from './WorkflowBoard.svelte';
  import WeddingBoard from './WeddingBoard.svelte';
  import { titlePlateStore } from '../../lib/editor/titlePlateStore.svelte';
  import TimelineDom from './TimelineDom.svelte';
  import ViewerPanel from './ViewerPanel.svelte';
  import EditorIcon from './EditorIcon.svelte';
  import LanguageToggleButton from '../LanguageToggleButton.svelte';
  import { nextLanguage, type Language } from '../../lib/i18n';
  import {
    createWorkflowState,
    normalizeWorkflowState,
    buildTimelineSlots,
    workflowCounts,
    resolveSlotAtFrame,
    buildHandoffManifest,
  } from '../../modules/montacut-workflow.mjs';
  import {
    createWeddingState,
    ensureGradeBlockAtTop,
    normalizeWeddingState,
    normalizeW4State,
    buildOutputPrecheck,
    resolveWeddingGradeTarget,
    weddingGateState,
    buildWeddingExportPlan,
    buildDeliverGate,
    resolveWeddingStageForAction,
    weddingGradeAppliedMatches,
  } from '../../modules/montacut-wedding.mjs';

  interface Props {
    onOpenReference: () => void;
    language: Language;
    onLanguageChange: (language: Language) => void;
  }

  let { onOpenReference, language, onLanguageChange }: Props = $props();

  function tr(ko: string, en: string, ja: string): string {
    return language === 'ja' ? ja : language === 'en' ? en : ko;
  }

  const STATUS_KEYS: ReadonlyArray<readonly [string, string, string]> = [
    ['로드 완료', 'Loaded', '読み込み完了'],
    ['로드 완료 · 미리보기 불러오는 중…', 'Loaded · loading preview…', '読み込み完了 · プレビュー読込中…'],
    ['로드 완료 · 미리보기 준비됨', 'Loaded · preview ready', '読み込み完了 · プレビュー準備完了'],
    ['로드 완료 · 빈 프레임 (클립 없음)', 'Loaded · empty frame (no clips)', '読み込み完了 · 空フレーム（クリップなし）'],
    ['저장 완료', 'Saved', '保存完了'],
    ['편집 완료', 'Edit applied', '編集完了'],
    ['실행 취소', 'Undo', '元に戻す'],
    ['다시 실행', 'Redo', 'やり直す'],
  ];
  $effect(() => {
    const current = language;
    const match = STATUS_KEYS.find((row) => row.includes(statusBanner));
    if (!match) return;
    const next = current === 'ja' ? match[2] : current === 'en' ? match[1] : match[0];
    if (next !== statusBanner) statusBanner = next;
  });

  let boot = $state<BootstrapResp | null>(null);
  const assetDisplayNames = $derived(
    boot ? buildAssetDisplayNames(boot.project.assets) : new Map<string, string>()
  );
  const clipDisplayNames = $derived(
    boot ? buildClipDisplayNames(boot.project.timeline.clips, boot.project.assets) : new Map<string, string>()
  );
  const projectDisplayName = $derived(
    boot?.project.timeline.sequence.name?.trim() ||
      (language === 'ja' ? 'プロジェクト' : language === 'en' ? 'Project' : '프로젝트')
  );
  const conflictMessageLabels = {
    assetLabel: (assetId: string) => assetDisplayNames.get(assetId) ?? '자산',
    lockLabel: (_lockId: string, index: number) => `잠금 ${index + 1}`,
  };
  const clipLabelForStatus = (clipId: string) => clipDisplayNames.get(clipId) ?? '클립';
  let bootLoading = $state(true);
  let loadError = $state<string | null>(null);
  let workflowState = $state<any>(createWorkflowState());
  let workflowBusy = $state(false);
  let workflowBoardOpen = $state(false);
  let workflowHoverSlotId = $state<string | null>(null);
  let weddingState = $state<any>(createWeddingState());
  let weddingBusy = $state(false);
  let weddingBoardOpen = $state(false);
  let titlePlateOpen = $state(false);
  let titlePlateRev = $state(0);
  let mediaBinTab = $state<'media' | 'text'>('media');
  const workflowTimelineSlots = $derived(buildTimelineSlots(workflowState));
  const workflowCountsView = $derived(workflowCounts(workflowState));

  async function refreshWeddingState() {
    try {
      const res = await fetchWeddingState();
      weddingState = normalizeWeddingState(res.state);
    } catch {
      // Older hosts may not expose wedding endpoints; keep local default state.
    }
    if (boot) {
      try {
        const fresh = await fetchBootstrap();
        boot = {
          ...boot,
          project: fresh.project,
          hashes: fresh.hashes,
          pre_render_gate: fresh.pre_render_gate,
          dirty: fresh.dirty,
        };
      } catch {
        /* keep current project snapshot if bootstrap refresh fails */
      }
    }
  }

  function setSafeZone15Guide(visible: boolean) {
    safeAreaGuide = setSafeAreaGuideRatio(safeAreaGuide, 'titleSafe', 0.7);
    safeAreaGuide = setSafeAreaGuideLayersVisible(safeAreaGuide, {
      actionSafe: !visible,
      subtitleSafe: !visible,
      titleSafe: visible,
    });
  }

  async function handleWeddingAction(action: Record<string, unknown>): Promise<boolean> {
    if (resolveWeddingStageForAction(String(action.action)) === 'edit' && workflowState.stage !== 'edit' && !workflowBusy) {
      await handleWorkflowAction({ action: 'set_stage', stage: 'edit' });
    }
    if (weddingBusy) return false;
    weddingBusy = true;
    try {
      const res = await postWeddingAction(action);
      const nextWedding = normalizeWeddingState(res.state);
      weddingState = nextWedding;
      const actionName = String(action.action);
      if (res.workflowCuts && res.workflowCuts.length > 0) {
        await refreshWorkflowState();
      }
      if (['set_look_lut', 'set_lut_mix', 'set_skin_guard', 'set_film_texture'].includes(actionName) && boot) {
        const targetId = nextWedding.gradeAppliedClipId;
        if (nextWedding.grading?.lookLut?.applied === true && targetId) {
          const clip = boot.project.timeline.clips.find((c: any) => c.clip_id === targetId);
          if (clip) {
            const merged = ensureGradeBlockAtTop(clip.effects ?? [], nextWedding.grading);
            const resp = await setClipEffects(targetId, merged);
            applyEditOutcome(resp);
          }
        }
      }
      if (actionName === 'set_subtitle_editing') {
        setSafeZone15Guide(action.editing === true);
      }
      if (['add_subtitle', 'remove_subtitle', 'clear_subtitles', 'set_subtitle_editing'].includes(actionName)) {
        try {
          const fresh = await fetchBootstrap();
          if (boot) {
            boot = {
              ...boot,
              project: fresh.project,
              hashes: fresh.hashes,
              pre_render_gate: fresh.pre_render_gate,
              dirty: fresh.dirty,
            };
          }
        } catch {
          /* keep current project snapshot if bootstrap refresh fails */
        }
      }
      statusBanner = `웨딩 · ${actionName} 완료`;
      return true;
    } catch (err) {
      statusBanner = `웨딩 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
      return false;
    } finally {
      weddingBusy = false;
    }
  }

  const weddingGradeTarget = $derived(boot ? resolveWeddingGradeTarget(
    boot.project.timeline.clips, boot.project.timeline.tracks,
    (boot.view_state.selected_clip_ids?.[0] ?? null) as any,
  ) : { status: 'none', targetClipId: null, notice: '비디오 컷을 선택하세요' });
  const weddingSelectedClipId = $derived(weddingGradeTarget.targetClipId);
  const weddingActive = $derived(weddingBoardOpen || weddingState.projectId != null);
  const weddingPrecheck = $derived(buildOutputPrecheck(
    { ...weddingState, w4: normalizeW4State(weddingState.w4) }, workflowState,
    { subtitleCount: boot ? boot.project.timeline.subtitles.length : undefined },
  ));
  const weddingGate = $derived({
    blocked: weddingGateState(weddingPrecheck) !== 'READY',
    reasons: weddingPrecheck.reasons.filter((reason): reason is string => typeof reason === 'string'),
    summary: buildWeddingExportPlan().summary,
    loudness: weddingState.w4?.loudness ? {
      integratedLufs: weddingState.w4.loudness.integratedLufs,
      truePeakDbtp: weddingState.w4.loudness.truePeakDbtp,
    } : null,
  });
  const weddingDeliverGate = $derived(buildDeliverGate(
    weddingState,
    workflowState,
    boot?.project?.current_rev,
  ));
  const weddingGradeMonitorMatches = $derived.by(() => {
    if (!boot) return false;
    const clipId = weddingState.gradeAppliedClipId;
    if (!clipId) return false;
    const clip = boot.project.timeline.clips.find((c: any) => c.clip_id === clipId);
    if (!clip) return false;
    return weddingGradeAppliedMatches(clip.effects ?? [], weddingState.grading);
  });

  async function handleApplyWeddingGrade(clipId: string, _layers: any[]) {
    if (!boot) return;
    const resolved = resolveWeddingGradeTarget(boot.project.timeline.clips, boot.project.timeline.tracks, clipId as any);
    if (resolved.status === 'audio-redirect' || resolved.status === 'none') {
      statusBanner = resolved.notice ?? '비디오 컷을 선택하세요';
      return;
    }
    const clip = boot.project.timeline.clips.find((c) => c.clip_id === resolved.targetClipId);
    const targetId = resolved.targetClipId;
    if (!targetId) {
      statusBanner = '그레이딩 적용 대상 클립이 없습니다';
      return;
    }
    try {
      if (workflowState.stage !== 'edit' && !workflowBusy) await handleWorkflowAction({ action: 'set_stage', stage: 'edit' });
      const merged = ensureGradeBlockAtTop(clip?.effects ?? [], weddingState.grading);
      const resp = await setClipEffects(targetId, merged);
      applyEditOutcome(resp);
      await handleWeddingAction({ action: 'apply_grade', clipId: targetId });
      statusBanner = `웨딩 그레이딩 3단 고정 블록 적용 · ${clipDisplayNames.get(targetId) ?? '클립'}`;
    } catch (err) {
      statusBanner = `그레이딩 적용 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
    }
  }

  function toggleTitlePlatePanel() {
    titlePlateOpen = !titlePlateOpen;
    if (titlePlateOpen) {
      mediaBinTab = 'text';
      weddingBoardOpen = false;
      workflowBoardOpen = false;
      void titlePlateStore.refresh(false);
    }
  }

  function handleTitlePlateChanged() {
    titlePlateRev += 1;
    if (boot) void presentAt(playheadFrame);
  }

  $effect(() => {
    titlePlateStore.setEditing(titlePlateOpen);
  });

  $effect(() => {
    if (mediaBinTab === 'media' && titlePlateOpen) titlePlateOpen = false;
  });

  $effect(() => {
    if (!boot) return;
    const seq = boot.project.timeline.sequence;
    titlePlateStore.configure(
      boot.project.project_id,
      seq.width,
      seq.height,
      seq.fps.num,
      seq.fps.den,
    );
  });

  $effect(() => {
    titlePlateStore.setPlayhead(playheadFrame);
  });

  $effect(() => {
    titlePlateStore.onChanged = handleTitlePlateChanged;
  });

  async function toggleWeddingBoard() {
    weddingBoardOpen = !weddingBoardOpen;
    if (weddingBoardOpen) {
      workflowBoardOpen = false;
      await Promise.all([refreshWeddingState(), refreshWorkflowState()]);
      if (workflowState.stage === 'slate' && !workflowBusy) {
        const allPassed = workflowCountsView.total > 0 && workflowCountsView.approved === workflowCountsView.total;
        await handleWorkflowAction({ action: 'set_stage', stage: allPassed ? 'edit' : 'brief' });
      }
    }
  }

  async function refreshWorkflowState() {
    try {
      const res = await fetchWorkflowState();
      workflowState = normalizeWorkflowState(res.state);
    } catch {
      // Older hosts may not expose workflow endpoints; keep local default state.
    }
  }

  async function handleWorkflowAction(action: Record<string, unknown>) {
    if (workflowBusy) return;
    workflowBusy = true;
    try {
      const res = await postWorkflowAction(action);
      workflowState = normalizeWorkflowState(res.state);
      statusBanner = `워크플로우 · ${String(action.action)} 완료`;
    } catch (err) {
      statusBanner = `워크플로우 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
    } finally {
      workflowBusy = false;
    }
  }

  async function toggleWorkflowBoard() {
    workflowBoardOpen = !workflowBoardOpen;
    if (workflowBoardOpen) {
      weddingBoardOpen = false;
      await refreshWorkflowState();
    }
  }

  async function handleWorkflowStage(stage: string) {
    await handleWorkflowAction({ action: 'set_stage', stage });
    if (stage === 'slate') {
      workflowBoardOpen = true;
      weddingBoardOpen = false;
      await refreshWorkflowState();
    } else {
      weddingBoardOpen = true;
      workflowBoardOpen = false;
      await refreshWeddingState();
    }
  }

  async function handleWorkflowSeed() {
    workflowBoardOpen = true;
    await handleWorkflowAction({ action: 'seed_synthetic' });
  }

  function downloadWorkflowHandoff() {
    const manifest = buildHandoffManifest(workflowState, { generatedAt: new Date().toISOString() });
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'handoff.json';
    a.click();
    URL.revokeObjectURL(url);
    statusBanner = `handoff.json 내보내기 · 통과 ${manifest.approvedSlotIds.length} · 해치 ${manifest.hatchSlotIds.length}`;
  }
  let statusBanner = $state<string>(tr('데스크톱 호스트 연결 중...', 'Connecting to desktop host...', 'デスクトップホストに接続中...'));
  let scrubEpoch = $state(0);

  let playheadFrame = $state(0);
  const workflowActiveSlotId = $derived(resolveSlotAtFrame(workflowState, playheadFrame)?.slotId ?? null);
  let isPlaying = $state(false);
  let playbackRate = $state(1.0);
  let decodeMs = $state(0);
  let presentMs = $state(0);
  let avDriftMs = $state(0);
  let cacheHit = $state(false);

  // Neon I-03: preview overlays default OFF.
  let showSafeArea = $state(false);
  const SAFE_AREA_GUIDE_STORAGE_KEY = 'montacut-preview-safe-area-guide';
  function loadSafeAreaGuideState() {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(SAFE_AREA_GUIDE_STORAGE_KEY) : null;
      if (raw) return deserializeSafeAreaGuideState(raw);
    } catch {
      /* fall back to defaults on corrupt storage */
    }
    return createSafeAreaGuideState({ canvas: { width: 1920, height: 1080 } });
  }
  let safeAreaGuide = $state(loadSafeAreaGuideState());
  let showTimecode = $state(false);
  let showSubtitles = $state(false);
  // 미리보기 전/후 비교 분할 (미리보기 전용 · MP4 출력과 무관).
  let previewSplit = $state<PreviewSplitSettings>({ ...PREVIEW_SPLIT_DEFAULTS });

  const PREVIEW_SPLIT_STORAGE_KEY = 'montacut-preview-split';

  function loadPreviewSplit(): PreviewSplitSettings {
    try {
      const raw = localStorage.getItem(PREVIEW_SPLIT_STORAGE_KEY);
      if (!raw) return { ...PREVIEW_SPLIT_DEFAULTS };
      return normalizePreviewSplit(JSON.parse(raw));
    } catch {
      // storage unavailable or corrupt payload: fall back to the default (off).
      return { ...PREVIEW_SPLIT_DEFAULTS };
    }
  }

  function persistPreviewSplit(split: PreviewSplitSettings) {
    try {
      localStorage.setItem(PREVIEW_SPLIT_STORAGE_KEY, JSON.stringify(split));
    } catch {
      // storage unavailable: the in-memory split still drives the preview.
    }
  }

  /** 분할 모드/비율 변경을 한 곳으로 모은다 (아이콘 토글 · 단축키 · 분할선 드래그 공용). */
  function applyPreviewSplit(next: Partial<PreviewSplitSettings>, announce = false) {
    previewSplit = normalizePreviewSplit({ ...previewSplit, ...next });
    persistPreviewSplit(previewSplit);
    if (announce) statusBanner = `미리보기 ${previewSplitSummary(previewSplit)}`;
    void presentAt(playheadFrame);
  }

  function togglePreviewSplit(nextMode: PreviewSplitMode = 'left_right') {
    applyPreviewSplit({ mode: togglePreviewSplitMode(previewSplit.mode, nextMode) }, true);
  }

  function setPreviewSplitMode(nextMode: PreviewSplitMode) {
    applyPreviewSplit({ mode: nextMode }, true);
  }

  function setPreviewSplitRatio(ratio: number) {
    applyPreviewSplit({ ratio }, previewSplit.mode !== 'off');
  }
  let toolMode = $state<ToolMode>('select');
  let pxPerSec = $state(48);
  let scrollPx = $state(0);
  let selectedSubtitleId = $state<string | null>(null);
  let selectedBeatId = $state<string | null>(null);
  let sourceAssetId = $state<string>('');
  // Astra 03: one shared source selection + explicit In/Out range for the media
  // bin, the top picker, and the keyboard insert/overwrite/replace actions.
  let sourceRangeFrames = $state<{ start: number; end: number } | null>(null);
  let lastNativeExternalDropAt = 0;

  let activePreset = $state<PresetId>('fcp');
  let keymapOverrides = $state<Partial<Record<ActionId, KeyBinding | null>>>({});
  let projectOpenDialogOpen = $state(false);
  let fileMenuOpen = $state(false);
  let moreMenuOpen = $state(false);
  let saveBusy = $state(false);
  let aspectBusy = $state(false);
  let keymapModalOpen = $state(false);
  let helpOverlayOpen = $state(false);
  let dragPreviewFrame = $state<number | null>(null);
  let hoverScrubFrame = $state<number | null>(null);
  let storageModalOpen = $state(false);
  let proxyModalOpen = $state(false);
  let proxyStatus = $state<ProxyStatusResp | null>(null);
  let proxyPollTimer: ReturnType<typeof setInterval> | null = null;
  let aiViewMode = $state<'live' | 'background'>('background');
  let aiEvents = $state<import('../../lib/editor/aiLive').AiWorkEvent[]>([]);
  let aiEventSeq = 0;
  let alignOpen = $state(false);
  let alignBusy = $state(false);
  let alignError = $state<string | null>(null);
  let alignPlan = $state<AlignPlan | null>(null);
  let alignUndoPlan = $state<AlignPlan | null>(null);
  let alignUndoState: AlignUndoRecord[] = [];
  let alignClipIds: string[] = [];
  async function openSoundAlign(clipIds: string[], mainTrackIndex = 0) {
    if (!boot || clipIds.length === 0) return;
    alignClipIds = clipIds; alignOpen = true; alignBusy = true; alignError = null; alignPlan = null;
    try {
      const resp = await analyzeSoundAlign({ clip_ids: clipIds, main_track_index: mainTrackIndex });
      alignPlan = resp.plan;
    } catch (e) {
      alignError = e instanceof Error ? e.message : '정렬 미리보기를 만들지 못했습니다.';
    } finally { alignBusy = false; }
  }
  async function applySoundAlign() {
    if (!boot || !alignPlan) return;
    const fps = boot.project.timeline.sequence.fps;
    const suffix = Date.now().toString(36);
    const nonSubtitle = [...boot.project.timeline.tracks]
      .filter((t) => t.kind !== 'subtitle')
      .sort((a, b) => a.order - b.order);
    const mainAssignment = alignPlan.assignments.find((a) => a.isMainTrack) ?? alignPlan.assignments[0];
    const mainClip = mainAssignment
      ? boot.project.timeline.clips.find((c) => c.clip_id === mainAssignment.clipId)
      : null;
    const mainTrackId =
      mainClip?.track_id ??
      nonSubtitle.find((t) => !t.kind.includes('guide'))?.track_id ??
      nonSubtitle[0]?.track_id ??
      null;
    if (!mainTrackId) return;
    const trackForIndex = new Map<number, string>();
    trackForIndex.set(alignPlan.mainTrackIndex, mainTrackId);
    const mmSeq = nextMultiMouseSeq();
    const mmActions = alignPlan.assignments.map((a, index) => ({
      id: `mm-align-${mmSeq}-${index}`,
      seq: mmSeq + index,
      command: 'SoundAlign',
      kind: 'move',
      label: '사운드 정렬',
      actionColor: '',
      clipId: a.clipId,
      clipIds: [a.clipId],
      scope: 'clip',
      category: 'batch',
    }));
    const mmHandle = startMultiMouseEffect(mmActions, {
      category: 'batch',
      label: '사운드 위치 정렬',
    });
    const mmT0 = performance.now();
    let nextOrder = Math.max(0, ...boot.project.timeline.tracks.map((t) => t.order)) + 1;
    for (let i = 0; i < alignPlan.trackCount; i++) {
      if (trackForIndex.has(i)) continue;
      const trackId = `trk_align_${i + 1}_${suffix}`;
      let resp;
      try {
        resp = await commitManualCommand({
          AddTrack: {
            track: {
              track_id: trackId,
              kind: 'audio_master',
              order: nextOrder++,
              magnetic_mode: false,
              muted: false,
              export_enabled: true,
            },
          },
        });
      } catch (e) {
        completeMultiMouseEffect(mmHandle, performance.now() - mmT0);
        statusBanner = `사운드 위치 정렬 트랙 추가 실패: ${e instanceof Error ? e.message : '알 수 없는 오류'}`;
        alignOpen = false;
        return;
      }
      applyEditOutcome(resp);
      if (resp.outcome.Rejected) {
        completeMultiMouseEffect(mmHandle, performance.now() - mmT0);
        alignOpen = false;
        return;
      }
      trackForIndex.set(i, trackId);
    }
    const nextUndoState: AlignUndoRecord[] = [];
    const moveOutcomes: AlignMoveOutcome[] = [];
    for (const a of alignPlan.assignments) {
      const clip = boot.project.timeline.clips.find((c) => c.clip_id === a.clipId);
      const fromState = {
        clipId: a.clipId,
        fromFrame: clip ? clip.tl_range.start.num : null,
        fromTrackId: clip ? clip.track_id : null,
      };
      const targetTrackId = trackForIndex.get(a.trackIndex) ?? mainTrackId;
      try {
        const resp = await commitPointerIntent({
          DragMoveClip: {
            clip_id: a.clipId,
            target_time: makeRationalTime(a.startFrame, fps),
            target_track_id: targetTrackId,
            snap_targets: [],
          },
        });
        applyEditOutcome(resp);
        const result = classifyAlignMoveOutcome(a.clipId, resp.outcome, conflictMessageLabels);
        moveOutcomes.push(result);
        if (result.status === 'applied') nextUndoState.push(fromState);
      } catch (e) {
        moveOutcomes.push(classifyAlignMoveException(a.clipId, e));
      }
    }
    const appliedIds = new Set(appliedAlignClipIds(moveOutcomes));
    const appliedTrackCount = new Set(
      alignPlan.assignments.filter((a) => appliedIds.has(a.clipId)).map((a) => a.trackIndex),
    ).size;
    alignUndoState = nextUndoState;
    alignUndoPlan = appliedIds.size > 0
      ? { ...alignPlan, undo: buildAppliedAlignUndo(alignPlan, moveOutcomes, nextUndoState) }
      : null;
    completeMultiMouseEffect(mmHandle, performance.now() - mmT0);
    statusBanner = formatAlignApplySummary({
      appliedCount: appliedIds.size,
      trackCount: alignPlan.trackCount,
      appliedTrackCount,
      unplacedCount: alignPlan.unplaced.length,
      outcomes: moveOutcomes,
      clipLabel: clipLabelForStatus,
    });
    alignOpen = false;
  }
  async function undoSoundAlign() {
    if (!boot || !alignUndoPlan) return;
    const fps = boot.project.timeline.sequence.fps;
    const undoOutcomes: AlignMoveOutcome[] = [];
    for (const u of alignUndoState) {
      if (u.fromFrame === null) continue;
      try {
        const resp = await commitPointerIntent({
          DragMoveClip: {
            clip_id: u.clipId,
            target_time: makeRationalTime(u.fromFrame, fps),
            target_track_id: u.fromTrackId ?? null,
            snap_targets: [],
          },
        });
        applyEditOutcome(resp);
        undoOutcomes.push(classifyAlignMoveOutcome(u.clipId, resp.outcome, conflictMessageLabels));
      } catch (e) {
        undoOutcomes.push(classifyAlignMoveException(u.clipId, e));
      }
    }
    const undoneIds = new Set(appliedAlignClipIds(undoOutcomes));
    const remainingRecords = alignUndoState.filter((u) => u.fromFrame !== null && !undoneIds.has(u.clipId));
    alignUndoState = remainingRecords;
    if (remainingRecords.length === 0) {
      alignUndoPlan = null;
      statusBanner = '사운드 위치 정렬을 되돌렸습니다.';
    } else {
      const remainingIds = new Set(remainingRecords.map((u) => u.clipId));
      alignUndoPlan = { ...alignUndoPlan, undo: alignUndoPlan.undo.filter((u) => remainingIds.has(u.clipId)) };
      statusBanner = formatAlignUndoSummary({
        undoneCount: undoneIds.size,
        remainingCount: remainingRecords.length,
        outcomes: undoOutcomes,
        clipLabel: clipLabelForStatus,
      });
    }
    alignOpen = false;
  }
  function recordAiEvent(payload: unknown) {
    aiEventSeq += 1;
    void import('../../lib/editor/aiLive').then(({ classifyWorkEvent }) => {
      const event = classifyWorkEvent(payload, aiEventSeq);
      if (event) aiEvents = [...aiEvents.slice(-199), event];
    });
  }
  async function exportAiRecording() {
    const { buildRecordingExport } = await import('../../lib/editor/aiLive');
    const blob = new Blob([buildRecordingExport(aiEvents, boot?.project.project_id ?? 'project')], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'montacut-ai-live-recording.json';
    a.click();
    URL.revokeObjectURL(url);
  }
  let aiCursorCount = $state(3);
  let aiSpeed = $state(1);

  // 다중 마우스 편집 효과: 실제 편집 동작과 1:1로 연결된 다중 커서 계획/재생.
  interface MultiMouseSession {
    id: number;
    startedAt: number;
    finishAt: number;
    durationMs: number;
    plan: ReturnType<typeof buildMultiMousePlan>;
    category: string;
    label: string;
    status: 'running' | 'completed';
  }
  let multiMouseSettings = $state(loadMultiMouseSettings());
  let multiMouseSession = $state<MultiMouseSession | null>(null);
  const computeMultiMouseRunWindow = resolveMultiMouseRunWindow as unknown as (input: {
    plannedDurationMs?: number;
    actualDurationMs?: number | null;
    minVisibleMs?: number;
    speed?: number;
  }) => { durationMs: number; endsWithWork: boolean; minVisibleMs: number };
  let multiMouseSeq = 0;
  let multiMouseActionSeq = 0;
  let multiMouseClearTimer: ReturnType<typeof setTimeout> | null = null;
  let selectionClipSeq = 0;

  // ── p63 사운드 비주얼라이저: p62 FFT 분석 공유 + 미리보기/투명 클립 생성 ──
  let visualizerSettings = $state(
    loadVisualizerSettings(typeof window !== 'undefined' ? window.localStorage : undefined),
  );
  let visualizerAnalysisData = $state.raw<{ key: string; analysis: any; mono: Float32Array } | null>(null);
  let visualizerSequence = $state.raw<any | null>(null);
  let visualizerAnalysisStatus = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let visualizerAnalysisText = $state('');
  let visualizerRenderBusy = $state(false);
  let visualizerRenderStatus = $state('');

  const visualizerAudioKey = $derived.by(() => {
    if (!boot) return '';
    const p = boot.project;
    const assets = p.assets
      .filter((a) => a.media_kind === 'audio' || a.embedded_audio_present)
      .map((a) => `${a.asset_id}:${a.content_sha256}`)
      .join(',');
    return `${p.project_id}|${assets}`;
  });
  const visualizerAudioAssetId = $derived.by(() => {
    if (!boot) return '';
    const list = boot.project.assets.filter(
      (a) => a.media_kind === 'audio' || a.embedded_audio_present,
    );
    return (
      list.find((a) => a.role === 'master_audio')?.asset_id ??
      list.find((a) => a.media_kind === 'audio')?.asset_id ??
      list[0]?.asset_id ??
      ''
    );
  });
  const visualizerEnergy = $derived.by(() => {
    if (!visualizerSequence) return [];
    const frames = visualizerSequence.frames;
    const bucket = Math.max(1, Math.ceil(frames.length / 300));
    const out: number[] = [];
    for (let i = 0; i < frames.length; i += bucket) {
      let peak = 0;
      for (let j = i; j < Math.min(frames.length, i + bucket); j++) {
        peak = Math.max(peak, frames[j].energy ?? 0);
      }
      out.push(peak);
    }
    return out;
  });
  const visualizerFps = $derived(
    visualizerSequence
      ? visualizerSequence.fps / Math.max(1, Math.ceil(visualizerSequence.frames.length / 300))
      : 30,
  );
  const visualizerBeats = $derived(visualizerSequence?.beats ?? []);
  const userMarkers = $derived(
    deserializeMarkerLayer(boot?.project?.marker_layer),
  );
  const userMarkerTotalFrames = $derived(
    Math.max(1, boot?.project?.timeline?.sequence?.target_duration?.num ?? 1),
  );
  function handleUserMarkersChange(next: any[]) {
    if (!boot) return;
    const layer = serializeMarkerLayer(next);
    void runCommand({ SetUserMarkers: { markers: layer.markers } });
  }
  function handleToggleSafeAreaGuideLayer(layer: string) {
    safeAreaGuide = toggleSafeAreaGuideLayer(safeAreaGuide, layer);
  }
  $effect(() => {
    if (!boot) return;
    const seq = boot.project.timeline.sequence;
    if (safeAreaGuide.canvas.width === seq.width && safeAreaGuide.canvas.height === seq.height) return;
    safeAreaGuide = setSafeAreaGuideCanvas(safeAreaGuide, { width: seq.width, height: seq.height });
  });
  $effect(() => {
    try {
      const raw = serializeSafeAreaGuideState(safeAreaGuide);
      if (typeof window !== 'undefined') window.localStorage?.setItem(SAFE_AREA_GUIDE_STORAGE_KEY, raw);
    } catch {
      /* storage unavailable: keep in-memory state */
    }
  });

  function updateVisualizerSettings(next: { enabled: boolean; options: Record<string, any> }) {
    visualizerSettings = saveVisualizerSettings(
      next,
      typeof window !== 'undefined' ? window.localStorage : undefined,
    );
  }
  function toggleVisualizerEnabled() {
    updateVisualizerSettings({ ...visualizerSettings, enabled: !visualizerSettings.enabled });
  }
  function updateVisualizerRect(rect: { x: number; y: number; w: number; h: number }) {
    updateVisualizerSettings({
      enabled: visualizerSettings.enabled,
      options: { ...visualizerSettings.options, rect },
    });
  }

  $effect(() => {
    if (!boot || !visualizerSettings.enabled) return;
    const key = visualizerAudioKey;
    if (!key || visualizerAnalysisData?.key === key) return;
    let cancelled = false;
    visualizerAnalysisStatus = 'loading';
    visualizerAnalysisText = '오디오 분석 중…';
    void (async () => {
      try {
        const res = await fetch('/api/audio/preview_wav', { cache: 'no-store' });
        if (!res.ok) throw new Error(`preview_wav ${res.status}`);
        const raw = await res.arrayBuffer();
        const AudioCtor = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!AudioCtor) throw new Error('AudioContext 없음');
        const ctx = new AudioCtor();
        const audio = await ctx.decodeAudioData(raw.slice(0));
        try {
          await ctx.close();
        } catch {
          /* ignore */
        }
        const sr = audio.sampleRate;
        const len = audio.length;
        const mono = new Float32Array(len);
        const chCount = Math.max(1, audio.numberOfChannels);
        for (let c = 0; c < chCount; c++) {
          const ch = audio.getChannelData(c);
          for (let i = 0; i < len; i++) mono[i] += ch[i] / chCount;
        }
        const providerAsset = boot?.project?.assets?.find(
          (a) => a.asset_id === visualizerAudioAssetId,
        );
        const provider = providerAsset?.content_sha256
          ? {
              assetId: providerAsset.asset_id,
              sampleRate: sr,
              channels: chCount,
              contentHash: providerAsset.content_sha256,
            }
          : null;
        const analysisAssetId = provider?.assetId ?? `preview:${key}`;
        const { analysis } = analyzeForVisualizer(mono, {
          sampleRate: sr,
          barCount: normalizeVisualizerOptions(visualizerSettings.options).barCount,
          assetId: analysisAssetId,
          provider,
          request: {
            assetId: analysisAssetId,
            channelIndex: null,
            startSample: 0,
            frameCount: null,
          },
        });
        if (cancelled) return;
        visualizerAnalysisData = { key, analysis, mono };
        visualizerAnalysisStatus = 'ready';
        visualizerAnalysisText = `${analysis.frames.length}프레임 분석`;
      } catch (err) {
        if (cancelled) return;
        visualizerAnalysisData = null;
        visualizerSequence = null;
        visualizerAnalysisStatus = 'error';
        visualizerAnalysisText = err instanceof Error ? err.message : '오디오 분석 실패';
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const data = visualizerAnalysisData;
    if (!data || !boot) {
      visualizerSequence = null;
      return;
    }
    const opts = normalizeVisualizerOptions(visualizerSettings.options);
    const fps = Math.max(1, Math.round(boot.fps_float || 30));
    visualizerSequence = buildVisualizerSequence({
      analysis: data.analysis,
      samples: data.mono,
      options: opts,
      fps,
      durationSec: data.analysis.durationSec,
    });
  });

  async function handleVisualizerRender() {
    if (!boot || visualizerRenderBusy) return;
    visualizerRenderBusy = true;
    visualizerRenderStatus = '투명 비주얼라이저 클립 생성 중…';
    try {
      const seq = boot.project.timeline.sequence;
      const fps = Math.max(1, Math.round(boot.fps_float || 30));
      const opts = normalizeVisualizerOptions(visualizerSettings.options);
      const audioDur = visualizerAnalysisData?.analysis?.durationSec ?? null;
      const remaining = Math.max(0.1, (seq.target_duration.num - playheadFrame) / fps);
      const dur = audioDur ? Math.min(remaining, audioDur) : remaining;
      const recipe = buildVisualizerRenderRequest({
        asset_id: visualizerAudioAssetId || undefined,
        style: opts.style,
        options: opts,
        timeline_start_frame: playheadFrame,
        duration_sec: Math.max(0.1, Math.min(dur, 600)),
        width: seq.width,
        height: seq.height,
        fps,
        add_to_timeline: true,
        ...(shouldShowMultiMouse(multiMouseSettings, 'ai')
          ? { multi_mouse: buildMultiMouseApiOption(multiMouseSettings, 'ai') }
          : {}),
      });
      const resp = await renderVisualizerClip(recipe);
      boot = {
        ...boot,
        project: resp.project,
        view_state: resp.view_state,
        hashes: resp.hashes,
        dirty: resp.dirty,
        can_undo: resp.can_undo,
        can_redo: resp.can_redo,
        pre_render_gate: resp.pre_render_gate,
      };
      visualizerRenderStatus = `클립 생성 완료 · ${Math.round(resp.total_ms)}ms (분석 ${Math.round(resp.analysis_ms)} · 렌더 ${Math.round(resp.render_ms)} · 인코딩 ${Math.round(resp.encode_ms)}) · ${resp.width}×${resp.height} · ${resp.frame_count}f`;
      statusBanner = `비주얼라이저 클립 생성 · ${resp.rel_path}`;
      void presentAt(playheadFrame);
      void refreshReviewStateSilently();
    } catch (err) {
      visualizerRenderStatus = err instanceof Error ? err.message : '비주얼라이저 클립 생성 실패';
      statusBanner = visualizerRenderStatus;
    } finally {
      visualizerRenderBusy = false;
    }
  }

  function updateMultiMouseSettings(
    patch: Partial<ReturnType<typeof loadMultiMouseSettings>>
  ) {
    multiMouseSettings = saveMultiMouseSettings({ ...multiMouseSettings, ...patch });
    if (!multiMouseSettings.enabled && multiMouseSession) skipMultiMouse();
  }

  function clearMultiMouseTimer() {
    if (multiMouseClearTimer) {
      clearTimeout(multiMouseClearTimer);
      multiMouseClearTimer = null;
    }
  }

  function scheduleMultiMouseClear(token: number) {
    clearMultiMouseTimer();
    const current = multiMouseSession;
    if (!current || current.id !== token) return;
    const wait = Math.max(80, current.finishAt - performance.now()) + 180;
    multiMouseClearTimer = setTimeout(() => {
      if (multiMouseSession?.id === token) multiMouseSession = null;
      multiMouseClearTimer = null;
    }, wait);
  }

  function nextMultiMouseSeq(): number {
    multiMouseActionSeq += 1;
    return multiMouseActionSeq;
  }

  function resolveMultiMouseTargets(
    actions: ReturnType<typeof classifyMultiMouseActions>
  ) {
    if (typeof document === 'undefined') return actions;
    return actions.map((action, index) => {
      let el: Element | null = null;
      if (action.clipId) {
        const raw = action.clipId;
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(raw)
            : raw.replace(/"/g, '\\"');
        el = document.querySelector(`[data-clip-id="${escaped}"]`);
      }
      if (!el && action.kind === 'effect') {
        el = document.querySelector(
          '[data-testid="inspector-panel-effects"], [data-testid="effects-panel"]'
        );
      }
      if (!el) el = document.querySelector('[data-testid="timeline-panel"]');
      if (el) {
        const rect = el.getBoundingClientRect();
        return {
          ...action,
          target: {
            x: Math.max(0, rect.left + rect.width / 2),
            y: Math.max(0, rect.top + rect.height / 2),
          },
        };
      }
      return {
        ...action,
        target: {
          x: (window.innerWidth || 1280) * (0.18 + (index % 4) * 0.2),
          y: (window.innerHeight || 800) * 0.7,
        },
      };
    });
  }

  function startMultiMouseEffect(
    rawActions: unknown,
    opts: { category?: string; label?: string } = {}
  ) {
    if (typeof window === 'undefined') return null;
    const inputActions = Array.isArray(rawActions) ? rawActions : [];
    if (inputActions.length === 0) return null;
    const first = inputActions[0] as { category?: string };
    const category = opts.category ?? first?.category ?? 'batch';
    if (!shouldShowMultiMouse(multiMouseSettings, category)) return null;
    const expanded = expandMultiMouseActions(
      inputActions as ReturnType<typeof classifyMultiMouseActions>,
      boot?.project ?? []
    );
    if (expanded.length === 0) return null;
    const resolved = resolveMultiMouseTargets(expanded);
    const plan = buildMultiMousePlan({
      actions: resolved,
      viewport: {
        width: window.innerWidth || 1280,
        height: window.innerHeight || 800,
      },
      speed: multiMouseSettings.speed,
      cursorCount: multiMouseSettings.cursorCount,
      showTrail: multiMouseSettings.showTrail,
    });
    if (!plan.actions.length) return null;
    const startedAt = performance.now();
    const win = computeMultiMouseRunWindow({
      plannedDurationMs: plan.durationMs,
      speed: multiMouseSettings.speed,
      minVisibleMs: 240,
    });
    multiMouseSeq += 1;
    const token = multiMouseSeq;
    multiMouseSession = {
      id: token,
      startedAt,
      finishAt: startedAt + win.durationMs,
      durationMs: win.durationMs,
      plan,
      category,
      label: opts.label ?? plan.actions[0]?.label ?? '편집',
      status: 'running',
    };
    scheduleMultiMouseClear(token);
    return { token, startedAt, plan };
  }

  function completeMultiMouseEffect(
    handle: { token: number; startedAt: number; plan: ReturnType<typeof buildMultiMousePlan> } | null,
    actualDurationMs: number
  ) {
    if (!handle) return;
    const current = multiMouseSession;
    if (!current || current.id !== handle.token) return;
    const win = computeMultiMouseRunWindow({
      plannedDurationMs: handle.plan.durationMs,
      actualDurationMs,
      speed: multiMouseSettings.speed,
      minVisibleMs: 240,
    });
    multiMouseSession = {
      ...current,
      finishAt: handle.startedAt + win.durationMs,
      durationMs: win.durationMs,
      status: 'completed',
    };
    scheduleMultiMouseClear(handle.token);
  }

  function skipMultiMouse() {
    clearMultiMouseTimer();
    multiMouseSession = null;
  }

  function rangeMultiMouseActions(
    action: string,
    payload: Record<string, unknown>,
    clipIds: string[]
  ) {
    const seq = nextMultiMouseSeq();
    const make = (
      kind: string,
      label: string,
      clipId: string | null,
      index: number
    ) => ({
      id: `mm-range-${seq}-${index}`,
      seq: seq + index,
      command: 'RangeEdit',
      kind,
      label,
      actionColor: '',
      clipId,
      clipIds: clipId ? [clipId] : [],
      scope: clipId ? 'clip' : 'all',
      category: 'batch',
    });
    if (action === 'split') {
      const ids = clipIds.length > 0 ? clipIds : [null];
      return ids.map((id, i) => make('cut', '자르기', id, i));
    }
    if (action === 'delete') {
      const ids = clipIds.length > 0 ? clipIds : [null];
      return ids.map((id, i) => make('delete', '구간 삭제', id, i));
    }
    if (action === 'paste') {
      return [make('move', '클립 붙여넣기', null, 0)];
    }
    if (action === 'batch') {
      const kind =
        payload.volume_milli_db !== undefined || payload.gain_milli_db !== undefined
          ? 'audio'
          : 'effect';
      const label =
        payload.style !== undefined || payload.preset !== undefined
          ? '스타일 적용'
          : payload.speed !== undefined
            ? '속도 적용'
            : payload.volume_milli_db !== undefined || payload.gain_milli_db !== undefined
              ? '볼륨 적용'
              : payload.opacity_micro !== undefined
                ? '투명도 적용'
                : '일괄 적용';
      const ids = clipIds.length > 0 ? clipIds : [null];
      return ids.map((id, i) => make(kind, label, id, i));
    }
    return [];
  }
  let humanDrawerOpen = $state(false);
  let exportModalOpen = $state(false);
  let reviewPanelOpen = $state(false);
  let reviewState = $state<ReviewStateDto | null>(null);
  let reviewDiffResult = $state<ReviewDiffResponse | null>(null);
  let reviewBusy = $state(false);
  let confirmedFlashKeys = $state<string[]>([]);
  let pendingApplyContext = $state<{
    branchId: string;
    bundleIds: string[];
    flashRanges: JsonTimeRange[];
  } | null>(null);

  const activeReviewSelectionIds = $derived.by(() => {
    if (!reviewState || !boot) return [];
    const brId = boot.view_state.preview_branch_id ?? reviewState.branches[0]?.branch_id;
    if (!brId) return [];
    return reviewState.draft_selections[brId] ?? [];
  });
  const activeSelQuery = $derived(buildPreviewSelQueryParam(activeReviewSelectionIds));
  const proxyTriggerDisplay = $derived(summarizeProxyIconStatus(proxyStatus, { language }));
  const proxyStatusMap = $derived<Record<string, { status: string; progress: number }>>(
    Object.fromEntries((proxyStatus?.assets ?? []).map((a) => [a.asset_id, { status: a.status, progress: a.progress }]))
  );
  async function refreshProxyStatus() {
    try {
      proxyStatus = await fetchProxyStatus();
    } catch {
      // Older hosts may not expose the proxy status endpoint; keep last snapshot.
    }
  }
  const rangeSelection = $derived<RangeFrames | null>(
    boot ? rangeFromViewState(boot.view_state) : null
  );
  let liveRangeSelection = $state<RangeFrames | null>(null);
  const statusRangeSelection = $derived<RangeFrames | null>(
    liveRangeSelection ?? rangeSelection
  );

  // IR-09 pre-modal restore snapshot
  let conflictState = $state<{
    open: boolean;
    kind: 'Rejected' | 'ReviewPending';
    diagnostics: DiagnosticEnvelope[];
    restoreSelectionIds: string[];
    restorePlayheadFrame: number;
  } | null>(null);

  let timelineComponent: ReturnType<typeof TimelineDom> | null = $state(null);
  let timelineFocusEl: HTMLDivElement | null = $state(null);
  let rangeClipboard = $state<RangeClipboardClip[] | null>(null);
  let exportRange = $state<{ startFrame: number; endFrame: number } | null>(null);
  const imeState = createImeGuardState();
  const hostOs = detectHostOs();

  $effect(() => {
    if (toolMode !== 'razor' && hoverScrubFrame !== null) {
      hoverScrubFrame = null;
    }
  });

  const effectiveKeymap = $derived(resolveEffectiveKeymap(activePreset, keymapOverrides, hostOs));

  let disconnectWs: () => void = () => {};

  function applyBootstrap(data: BootstrapResp) {
    boot = data;
    if (!data.project.assets.some((a) => a.asset_id === sourceAssetId)) {
      // Preselect a usable source so replace works without hunting; this never
      // promotes a quarantined asset (promotion stays an explicit action).
      const usable =
        data.project.assets.find((a) => a.pool_status === 'active_valid') ??
        data.project.assets[0];
      sourceAssetId = usable?.asset_id ?? '';
      sourceRangeFrames = null;
    }
    if (data.review_state) {
      reviewState = data.review_state;
      if (
        data.review_state.branches.length > 0 ||
        data.review_state.solver_summary?.outcome === 'no_solution' ||
        data.review_state.solver_summary?.outcome === 'ruleset_lint_failed'
      ) {
        reviewPanelOpen = true;
      }
    }
    reviewDiffResult = null;
    playheadFrame = data.view_state.playhead.num;
    const parsedKm = parseCustomKeymapDoc(data.keymap_raw);
    if (parsedKm) {
      activePreset = parsedKm.base_preset;
      keymapOverrides = parsedKm.overrides;
    }
    loadError = null;
    if (language === 'ko') statusBanner = '로드 완료';
    else statusBanner = tr('로드 완료', 'Loaded', '読み込み完了');
    void presentAt(playheadFrame);
    if (data.view_state.preview_branch_id && data.review_state) {
      const sel = data.review_state.draft_selections[data.view_state.preview_branch_id] ?? [];
      void refreshPreviewDiffSilently(data.view_state.preview_branch_id, sel);
    }
    void refreshWorkflowState();
    void refreshWeddingState();
  }

  function applyReviewStateSync(next: ReviewStateDto) {
    reviewState = next;
    if (boot) {
      boot = {
        ...boot,
        branch_slots: next.branch_slots,
        view_state: {
          ...boot.view_state,
          preview_branch_id: next.preview_branch_id,
        },
      };
    }
  }

  async function refreshReviewStateSilently() {
    try {
      const next = await fetchReviewState();
      applyReviewStateSync(next);
    } catch {
      // Keep editor interactive even if sidecar query transiently fails
    }
  }

  async function refreshPreviewDiffSilently(branchId: string, bundleIds: string[]) {
    if (bundleIds.length === 0) {
      if (boot?.view_state.preview_branch_id === branchId) {
        reviewDiffResult = null;
      }
      return;
    }
    try {
      const diff = await previewReviewDiff({
        branch_id: branchId,
        selected_bundle_ids: bundleIds,
      });
      if (boot?.view_state.preview_branch_id === branchId) {
        reviewDiffResult = diff;
      }
    } catch {
      // Non-fatal: timeline still renders bundle/lock/allowed overlays without diff ops
    }
  }

  function dropTargetFromElement(
    el: Element | null,
    position?: { x: number; y: number } | null
  ): ExternalDropTarget {
    const row = el?.closest('[data-track-id]');
    const mediaBin = Boolean(el?.closest('[data-testid="media-bin"]'));
    let inTimeline = Boolean(
      el?.closest('[data-testid="timeline-panel"]') ||
        el?.closest('[data-testid="timeline-focus-target"]')
    );
    if (!mediaBin && !inTimeline && position) {
      const panel =
        timelineFocusEl?.closest('[data-testid="timeline-panel"]') ?? timelineFocusEl;
      const rect = panel?.getBoundingClientRect();
      if (
        rect &&
        position.x >= rect.left &&
        position.x <= rect.right &&
        position.y >= rect.top &&
        position.y <= rect.bottom
      ) {
        inTimeline = true;
      }
    }
    return resolveExternalDropTarget({
      mediaBin,
      trackId: row?.getAttribute('data-track-id') ?? null,
      trackKind: row?.getAttribute('data-track-kind') ?? null,
      inTimeline,
    });
  }

  function handleWindowDragOver(ev: DragEvent) {
    // Always block the webview's default file navigation/playback.
    ev.preventDefault();
    if (!ev.dataTransfer) return;
    try {
      if (Array.from(ev.dataTransfer.types ?? []).includes('Files')) {
        ev.dataTransfer.dropEffect = 'copy';
      }
    } catch {
      // Some drag data stores are read-only; preventDefault is the key part.
    }
  }

  function handleWindowDrop(ev: DragEvent) {
    ev.preventDefault();
    const files = ev.dataTransfer?.files;
    if (!files || files.length === 0) return;
    // The native wry drag-drop bridge fires just before/with the DOM drop.
    if (Date.now() - lastNativeExternalDropAt < 800) return;
    const paths = Array.from(files).map((file) => {
      const nativePath = (file as File & { path?: string }).path;
      return nativePath || file.name;
    });
    enqueueExternalDrop(
      paths,
      { x: ev.clientX, y: ev.clientY },
      ev.target instanceof Element ? ev.target : null
    );
  }

  function handleNativeExternalDrop(ev: Event) {
    const detail = (
      ev as CustomEvent<{ paths?: string[]; position?: { x?: number; y?: number } }>
    ).detail;
    if (!detail || !Array.isArray(detail.paths) || detail.paths.length === 0) return;
    lastNativeExternalDropAt = Date.now();
    const x = Number(detail.position?.x ?? 0);
    const y = Number(detail.position?.y ?? 0);
    const el = typeof document !== 'undefined' ? document.elementFromPoint(x, y) : null;
    enqueueExternalDrop(detail.paths, { x, y }, el);
  }

  let externalDropChain: Promise<void> = Promise.resolve();
  let externalDropSeq = 0;

  // Simultaneous Finder/DOM drops are serialized so the second response cannot
  // overwrite the first imported project snapshot and same-name files get
  // deterministic unique clip ids.
  function enqueueExternalDrop(
    paths: string[],
    position: { x: number; y: number },
    targetEl: Element | null
  ) {
    const seq = ++externalDropSeq;
    externalDropChain = externalDropChain
      .catch(() => undefined)
      .then(() => handleExternalDropPaths(paths, position, targetEl, seq));
  }

  const nativeExternalDropListener = (ev: Event) => handleNativeExternalDrop(ev);

  async function handleExternalDropPaths(
    paths: string[],
    position: { x: number; y: number },
    targetEl: Element | null,
    dropSeq = ++externalDropSeq
  ) {
    if (!boot || paths.length === 0) return;
    const target = dropTargetFromElement(targetEl, position);
    const classified = classifyExternalDropFiles(paths);
    let imported: JsonMediaAsset[] = [];
    const rejected: Array<{ name?: string; path?: string; reason: string }> =
      classified.rejected.map((r) => ({ name: r.name, path: r.path, reason: r.reason }));

    if (classified.accepted.length > 0) {
      try {
        const resp = await importMediaFiles(classified.accepted.map((f) => f.path));
        imported = resp.assets;
        rejected.push(...resp.rejected.map((r) => ({ path: r.path, reason: r.reason })));
        boot = {
          ...boot,
          project: resp.project,
          view_state: resp.view_state,
          hashes: resp.hashes,
          dirty: resp.dirty,
          can_undo: resp.can_undo,
          can_redo: resp.can_redo,
          pre_render_gate: resp.pre_render_gate,
        };
        if (imported.length > 0) {
          sourceAssetId = imported[0].asset_id;
          sourceRangeFrames = null;
        }
      } catch (err) {
        statusBanner = `외부 파일 가져오기 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
        return;
      }
    }

    let placedCount = 0;
    let skipped: Array<{ name?: string; path?: string; reason: string }> = [];
    if (target.kind === 'timeline' && imported.length > 0 && boot) {
      const fps = boot.project.timeline.sequence.fps;
      const plan = buildExternalDropPlacements({
        assets: imported,
        target,
        project: boot.project,
        fps,
        playheadFrame,
        pxPerSec,
        scrollPx,
        timelineLeftPx: timelineFocusEl?.getBoundingClientRect().left ?? 0,
        dropClientX: position.x,
        trackHeaderWidthPx: 190,
        snapTargets: collectDropSnapTargets(boot.project, playheadFrame, fps),
        snapEnabled: boot.view_state.snap_enabled,
        snapToleranceFrames: boot.view_state.snap_tolerance_frames,
        newClipIdSuffix: `${Date.now().toString(36)}_${dropSeq}`,
      });
      skipped = plan.skipped.map((s) => ({ name: s.name, path: s.path, reason: s.reason }));
      for (const intent of plan.placements) {
        recordAiEvent(intent);
        try {
          const resp = await commitPointerIntent(intent);
          applyEditOutcome(resp);
          if (resp.outcome.Committed) {
            placedCount += 1;
          } else {
            const code = resp.outcome.Rejected?.diagnostics[0]?.diagnostic.primary_code;
            rejected.push({
              name: assetDisplayNames.get(intent.DropAssetOverwrite.asset_id) ?? '파일',
              reason: code ? `타임라인 배치 거부(${code})` : '타임라인 배치 거부',
            });
          }
        } catch (err) {
          rejected.push({
            name: assetDisplayNames.get(intent.DropAssetOverwrite.asset_id) ?? '파일',
            reason: `배치 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`,
          });
        }
      }
    }

    statusBanner = buildExternalDropNotice({
      importedCount: imported.length,
      placedCount,
      rejected,
      skipped,
    });
  }

  async function handleImportDialog() {
    if (!boot) return;
    try {
      const resp = await importMediaDialog();
      boot = {
        ...boot,
        project: resp.project,
        view_state: resp.view_state,
        hashes: resp.hashes,
        dirty: resp.dirty,
        can_undo: resp.can_undo,
        can_redo: resp.can_redo,
        pre_render_gate: resp.pre_render_gate,
      };
      if (resp.assets.length > 0) {
        sourceAssetId = resp.assets[0].asset_id;
        sourceRangeFrames = null;
        statusBanner = `파일 ${resp.assets.length}개를 미디어 풀에 가져왔습니다`;
      } else if (resp.rejected.length > 0) {
        statusBanner = `가져오기 제외 ${resp.rejected.length}개 — ${resp.rejected[0].reason}`;
      } else {
        statusBanner = '가져오기 취소';
      }
    } catch (err) {
      statusBanner = `가져오기 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
    }
  }

  onMount(async () => {
    window.addEventListener('montacut:external-drop', nativeExternalDropListener);
    previewSplit = loadPreviewSplit();
    void refreshProxyStatus();
    proxyPollTimer = setInterval(() => { void refreshProxyStatus(); }, 1500);
    let loadedBoot: BootstrapResp | null = null;
    try {
      const data = await fetchBootstrap();
      applyBootstrap(data);
      loadedBoot = data;
    } catch (err) {
      loadError = err instanceof Error ? err.message : '데스크톱 호스트(/api/bootstrap)에 연결할 수 없습니다.';
      statusBanner = tr('호스트 미연결 (/reference 에서 U01 셸 열기 가능)', 'Host disconnected (U01 shell is available at /reference)', 'ホスト未接続（/reference で U01 シェルを開けます）');
    } finally {
      bootLoading = false;
    }

    disconnectWs = connectDetachedWs((tickMsg) => {
      if (tickMsg.kind === 'playback_tick' && tickMsg.playhead_frame !== undefined) {
        playheadFrame = tickMsg.playhead_frame;
        decodeMs = tickMsg.decode_ms ?? 0;
        presentMs = tickMsg.surface_present_ms ?? 0;
        avDriftMs = tickMsg.av_drift_ms ?? 0;
        cacheHit = Boolean(tickMsg.cache_hit);
        if (tickMsg.playback_rate !== undefined) {
          playbackRate = tickMsg.playback_rate;
        }
      } else if (tickMsg.kind === 'playback_done') {
        isPlaying = false;
        playbackRate = 1.0;
        if (tickMsg.playhead_frame !== undefined) {
          playheadFrame = tickMsg.playhead_frame;
        }
        if (tickMsg.error) {
          statusBanner = `재생 실패: ${tickMsg.error}`;
        }
      } else if (tickMsg.kind === 'detached_visibility' && boot) {
        boot = {
          ...boot,
          detached_visible: Boolean(tickMsg.detached_visible),
          surface_mode:
            tickMsg.surface_mode ?? (tickMsg.detached_visible ? 'detached' : 'embedded'),
        };
      } else if (tickMsg.kind === 'detached_keydown' && tickMsg.code) {
        const mapped = mapTaoCodeToDomCode(tickMsg.code);
        void dispatchActionByKeyEvent({
          code: mapped,
          shiftKey: tickMsg.shift,
          ctrlKey: tickMsg.ctrl,
          metaKey: tickMsg.meta,
          altKey: tickMsg.alt,
        });
      }
    });

    if (loadedBoot) {
      const queryMode =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('autorun')
          : null;
      const mode = queryMode || loadedBoot.autorun || 'none';
      const callbacks = {
        onStatus: (text: string) => {
          statusBanner = text;
        },
        onBootstrap: (next: BootstrapResp) => {
          applyBootstrap(next);
        },
        onToggleModalPreview: (open: boolean, kind: 'ir09' | 'human' | 'none') => {
          if (kind === 'human') {
            humanDrawerOpen = open;
          } else if (kind === 'ir09' && open && loadedBoot) {
            conflictState = {
              open: true,
              kind: 'Rejected',
              diagnostics: [],
              restoreSelectionIds: ['clp_expr_F'],
              restorePlayheadFrame: 300,
            };
          } else if (!open) {
            humanDrawerOpen = false;
            conflictState = null;
          }
        },
      };
      if (mode === 'parity_and_ux20') {
        void runUiParityAndUx20(loadedBoot, callbacks);
      } else if (mode === 'load_400_500') {
        void runUiLoad400_500(loadedBoot, callbacks);
      } else if (mode === 'all') {
        void (async () => {
          await runUiParityAndUx20(loadedBoot, callbacks);
          if (boot) {
            await runUiLoad400_500(boot, callbacks);
          }
        })();
      } else if (mode === 'u08_chorus_e2e') {
        void (async () => {
          statusBanner = 'U08 후렴 E2E 자동 검증 실행 중...';
          try {
            const rep = await runU08ChorusE2e();
            statusBanner = rep.ok
              ? `U08 Chorus E2E PASS (cuts=46, diff=${rep.a01_diff_count})`
              : 'U08 Chorus E2E FAIL';
          } catch (err) {
            statusBanner = err instanceof Error ? err.message : 'U08 Chorus E2E 실패';
          } finally {
            await postAutorunDone();
          }
        })();
      }
    }
  });

  onDestroy(() => {
    window.removeEventListener('montacut:external-drop', nativeExternalDropListener);
    if (proxyPollTimer) clearInterval(proxyPollTimer);
    clearMultiMouseTimer();
    disconnectWs();
  });

  function mapTaoCodeToDomCode(raw: string): string {
    if (raw === 'Space' || raw === 'Escape' || raw === 'Backspace') return raw;
    if (raw === 'BracketLeft' || raw === 'BracketRight' || raw === 'Minus' || raw === 'Equal') return raw;
    if (raw === 'ArrowLeft' || raw === 'ArrowRight' || raw === 'ArrowUp' || raw === 'ArrowDown') return raw;
    if (raw.startsWith('Key') || raw.startsWith('Digit')) return raw;
    return raw;
  }

  function handlePreviewStatus(state: 'loading' | 'ready' | 'error', detail?: string) {
    const loaded = tr('로드 완료', 'Loaded', '読み込み完了');
    const previewLoading = tr('로드 완료 · 미리보기 불러오는 중…', 'Loaded · loading preview…', '読み込み完了 · プレビュー読込中…');
    const previewReady = tr('로드 완료 · 미리보기 준비됨', 'Loaded · preview ready', '読み込み完了 · プレビュー準備完了');
    const previewGap = tr('로드 완료 · 빈 프레임 (클립 없음)', 'Loaded · empty frame (no clips)', '読み込み完了 · 空フレーム（クリップなし）');
    const previewPrefix = tr('미리보기 ', 'Preview ', 'プレビュー ');
    const previewRetry = tr('미리보기 다시 불러오는 중…', 'Preview reloading…', 'プレビュー再読込中…');
    if (state === 'error') {
      statusBanner = detail ? `${tr('미리보기 로드 실패', 'Preview load failed', 'プレビュー読込失敗')}: ${detail}` : tr('미리보기 로드 실패', 'Preview load failed', 'プレビュー読込失敗');
      return;
    }
    if (state === 'ready') {
      if (
        statusBanner === loaded ||
        statusBanner === previewLoading ||
        statusBanner === previewReady ||
        statusBanner === previewGap ||
        statusBanner.startsWith(previewPrefix)
      ) {
        statusBanner = detail === 'gap' ? previewGap : previewReady;
      }
      return;
    }
    if (
      statusBanner === loaded ||
      statusBanner === previewReady ||
      statusBanner.startsWith(previewPrefix)
    ) {
      statusBanner = statusBanner.startsWith(previewPrefix) ? previewRetry : previewLoading;
    }
  }

  async function presentAt(frame: number, epoch?: number) {
    if (!boot) return;
    // In the default app-integrated preview the <img> URL reacts to playheadFrame
    // directly, so a second server render here would duplicate decode work.
    if (boot.surface_mode !== 'detached' && !boot.detached_visible) return;
    const ep = epoch ?? ++scrubEpoch;
    try {
      const res = await presentPreviewFrame({
        timeline_frame: frame,
        epoch: ep,
        show_safe_area: showSafeArea,
        show_timecode: showTimecode,
        show_subtitles: showSubtitles,
      });
      if (ep !== scrubEpoch) return;
      if (!res.stale_rejected) {
        decodeMs = res.decode_ms;
        presentMs = res.surface_present_ms;
        cacheHit = res.cache_hit;
      }
    } catch (err) {
      if (ep !== scrubEpoch) return;
      statusBanner = `미리보기 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
    }
  }

  let playbackRestartSeq = 0;

  async function seekTo(frame: number) {
    if (!boot) return;
    const maxF = boot.project.timeline.sequence.target_duration.num;
    const clamped = Math.max(0, Math.min(maxF, Math.round(frame)));
    playheadFrame = clamped;
    scrubEpoch += 1;
    const ep = scrubEpoch;
    const restartSeq = ++playbackRestartSeq;
    void sendViewIntent({ seek_frame: clamped, epoch: scrubEpoch });
    if (isPlaying) {
      pauseOtherMediaPreviews(null);
      try {
        await controlPlayback({ action: 'stop' });
        if (restartSeq !== playbackRestartSeq || !isPlaying) return;
        await controlPlayback({ action: 'play', start_frame: clamped, rate: playbackRate });
        if (restartSeq !== playbackRestartSeq || !isPlaying) return;
      } catch (err) {
        if (restartSeq !== playbackRestartSeq) return;
        isPlaying = false;
        statusBanner = `재생 위치 이동 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
      }
    }
    if (restartSeq !== playbackRestartSeq) return;
    await presentAt(clamped, ep);
  }

  function applyEditOutcome(resp: EditOutcomeResp) {
    if (!boot) return;
    boot = {
      ...boot,
      project: resp.project,
      view_state: resp.view_state,
      hashes: resp.hashes,
      dirty: resp.dirty,
      can_undo: resp.can_undo,
      can_redo: resp.can_redo,
      pre_render_gate: resp.pre_render_gate,
    };

    if (resp.outcome.Rejected) {
      openConflictModal('Rejected', resp.outcome.Rejected.diagnostics);
      const diag = resp.outcome.Rejected.diagnostics[0];
      statusBanner = `거부: ${diag ? friendlyConflictMessage(diag.diagnostic.primary_code, diag.detail, conflictMessageLabels) : 'CONFLICT'} (6종 상태 불변)`;
      return;
    }
    if (resp.outcome.ReviewPending) {
      openConflictModal('ReviewPending', resp.outcome.ReviewPending.diagnostics);
      statusBanner = `검토 대기: ${resp.outcome.ReviewPending.reason}`;
      return;
    }
    if (resp.outcome.Committed) {
      statusBanner = tr('편집 완료', 'Edit applied', '編集完了');
      void presentAt(playheadFrame);
      void refreshReviewStateSilently();
    }
  }

  function applyBeatEditResp(resp: BeatEditHttpResp) {
    if (!boot) return;
    boot = {
      ...boot,
      project: resp.project,
      view_state: resp.view_state,
      hashes: resp.hashes,
      dirty: resp.dirty,
      can_undo: resp.can_undo,
      can_redo: resp.can_redo,
      pre_render_gate: resp.pre_render_gate,
    };
    void presentAt(playheadFrame);
    void refreshReviewStateSilently();
    if (shouldShowMultiMouse(multiMouseSettings, 'ai')) {
      const mmResp = normalizeMultiMouseResponse(resp.multi_mouse);
      const mmActions =
        mmResp && mmResp.actions.length > 0
          ? mmResp.actions
          : actionsFromApplied(resp.applied, {
              newClipIds: resp.new_clip_ids,
              category: 'ai',
              seq: nextMultiMouseSeq(),
            });
      const handle = startMultiMouseEffect(mmActions, {
        category: 'ai',
        label: 'AI 비트 편집',
      });
      completeMultiMouseEffect(handle, 0);
    }
  }

  function openConflictModal(kind: 'Rejected' | 'ReviewPending', diagnostics: DiagnosticEnvelope[]) {
    if (!boot) return;
    conflictState = {
      open: true,
      kind,
      diagnostics,
      restoreSelectionIds: [...boot.view_state.selected_clip_ids],
      restorePlayheadFrame: playheadFrame,
    };
  }

  async function closeConflictModal() {
    if (!conflictState || !boot) {
      conflictState = null;
      return;
    }
    const { restoreSelectionIds, restorePlayheadFrame } = conflictState;
    conflictState = null;
    await sendViewIntent({
      intent: { SelectClips: restoreSelectionIds },
      seek_frame: restorePlayheadFrame,
    });
    await sendViewIntent({ intent: { SetTimelineFocus: true } });
    boot = {
      ...boot,
      view_state: {
        ...boot.view_state,
        selected_clip_ids: restoreSelectionIds,
        timeline_focus: true,
      },
    };
    playheadFrame = restorePlayheadFrame;
    await tick();
    timelineFocusEl?.focus();
    statusBanner = 'IR-09 충돌 모달 닫힘 · 선택/재생헤드/타임라인 포커스 복원';
  }

  async function toggleOverlapMode() {
    if (!boot) return;
    const next = !(boot.project.timeline.overlap_mode === true);
    recordAiEvent({ SetOverlapMode: { enabled: next } });
    try {
      const resp = await setOverlapMode(next);
      applyEditOutcome(resp);
      if (boot) {
        const count = boot.project.timeline.clips.reduce(
          (n, c) => n + (c.effects ?? []).filter((l) => l.params?.overlapCrossfade === true).length,
          0
        );
        statusBanner = next
          ? `중첩 모드 ON · 겹침 크로스페이드 자동 적용 (${count}레이어)`
          : '중첩 모드 OFF · 기존 최상위 클립 재생';
      }
      void presentAt(playheadFrame);
    } catch (err) {
      statusBanner = `중첩 모드 전환 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
    }
  }

  async function runCommand(cmd: unknown, opts: { category?: string; label?: string } = {}) {
    recordAiEvent(cmd);
    const classified = classifyMultiMouseActions(cmd, nextMultiMouseSeq(), {
      category: opts.category,
    });
    const category = opts.category ?? classified[0]?.category ?? 'single';
    const handle = startMultiMouseEffect(classified, { category, label: opts.label });
    const t0 = performance.now();
    try {
      const resp = await commitManualCommand(cmd);
      applyEditOutcome(resp);
      completeMultiMouseEffect(handle, performance.now() - t0);
    } catch (err) {
      completeMultiMouseEffect(handle, performance.now() - t0);
      statusBanner = err instanceof Error ? err.message : tr('명령 실행 실패', 'Command failed', 'コマンド実行失敗');
    }
  }

  async function runKeyboardIntent(intent: unknown, opts: { category?: string; label?: string } = {}) {
    recordAiEvent(intent);
    const classified = classifyMultiMouseActions(intent, nextMultiMouseSeq(), {
      category: opts.category,
    });
    const category = opts.category ?? classified[0]?.category ?? 'single';
    const handle = startMultiMouseEffect(classified, { category, label: opts.label });
    const t0 = performance.now();
    try {
      const resp = await commitKeyboardIntent(intent);
      applyEditOutcome(resp);
      completeMultiMouseEffect(handle, performance.now() - t0);
    } catch (err) {
      completeMultiMouseEffect(handle, performance.now() - t0);
      statusBanner = err instanceof Error ? err.message : tr('키보드 명령 실패', 'Keyboard command failed', 'キーボードコマンド失敗');
    }
  }

  async function runPointerIntent(intent: unknown, opts: { category?: string; label?: string } = {}) {
    recordAiEvent(intent);
    const classified = classifyMultiMouseActions(intent, nextMultiMouseSeq(), {
      category: opts.category,
    });
    const category = opts.category ?? classified[0]?.category ?? 'single';
    const handle = startMultiMouseEffect(classified, { category, label: opts.label });
    const t0 = performance.now();
    try {
      const resp = await commitPointerIntent(intent);
      applyEditOutcome(resp);
      completeMultiMouseEffect(handle, performance.now() - t0);
      return resp;
    } catch (err) {
      completeMultiMouseEffect(handle, performance.now() - t0);
      statusBanner = err instanceof Error ? err.message : tr('포인터 명령 실패', 'Pointer command failed', 'ポインターコマンド失敗');
      return null;
    }
  }

  async function replaceSelectedFromContext(clipIds?: string[]) {
    if (!boot) return;
    if (clipIds && clipIds.length > 0) {
      const res = await sendViewIntent({ intent: { SelectClips: clipIds } });
      if (res.view_state) boot = { ...boot, view_state: res.view_state };
    }
    await executeAction('ACT-16');
  }

  async function duplicateSelectedFromContext(clipIds?: string[]) {
    if (!boot) return;
    if (clipIds && clipIds.length > 0) {
      const res = await sendViewIntent({ intent: { SelectClips: clipIds } });
      if (res.view_state) boot = { ...boot, view_state: res.view_state };
    }
    await executeAction('ACT-32');
  }

  async function runAudioDetachAction(op: 'detach' | 'reattach', clipIds?: string[]) {
    if (!boot) return;
    const ids = clipIds && clipIds.length > 0 ? clipIds : selectedClipIdsForAction();
    if (ids.length === 0) {
      statusBanner = op === 'detach' ? '오디오를 분리할 클립을 선택하세요' : '다시 연결할 오디오 클립을 선택하세요';
      return;
    }
    const seq = nextMultiMouseSeq();
    const mmActions = ids.map((id, index) => ({
      id: `mm-audio-${seq}-${index}`,
      seq: seq + index,
      command: 'AudioDetach',
      kind: 'audio',
      label: op === 'detach' ? '오디오 분리' : '오디오 연결',
      actionColor: '',
      clipId: id,
      clipIds: [id],
      scope: 'clip',
      category: ids.length > 1 ? 'batch' : 'single',
    }));
    const handle = startMultiMouseEffect(mmActions, {
      category: ids.length > 1 ? 'batch' : 'single',
      label: op === 'detach' ? '오디오 분리' : '오디오 연결',
    });
    const t0 = performance.now();
    try {
      const resp = await editAudioDetach({
        operations: [{ op, clip_ids: ids }],
        selected_clip_ids: ids,
        multi_mouse: shouldShowMultiMouse(multiMouseSettings, ids.length > 1 ? 'batch' : 'single')
          ? buildMultiMouseApiOption(multiMouseSettings, ids.length > 1 ? 'batch' : 'single')
          : null,
      });
      completeMultiMouseEffect(handle, performance.now() - t0);
      boot = {
        ...boot,
        project: resp.project,
        view_state: resp.view_state,
        hashes: resp.hashes,
        dirty: resp.dirty,
        can_undo: resp.can_undo,
        can_redo: resp.can_redo,
        pre_render_gate: resp.pre_render_gate,
      };
      statusBanner =
        op === 'detach'
          ? `오디오 분리 완료 (${resp.new_clip_ids.length}개)`
          : `오디오 다시 연결 완료 (${resp.removed_clip_ids.length}개)`;
      void presentAt(playheadFrame);
      void refreshReviewStateSilently();
    } catch (err) {
      completeMultiMouseEffect(handle, performance.now() - t0);
      statusBanner = `${op === 'detach' ? '오디오 분리' : '오디오 연결'} 실패: ${
        err instanceof Error ? err.message : '알 수 없는 오류'
      }`;
    }
  }

  async function handleUndo() {
    if (!boot) return;
    const resp = await commitUndo();
    boot = {
      ...boot,
      project: resp.project,
      view_state: resp.view_state,
      hashes: resp.hashes,
      dirty: resp.dirty,
      can_undo: resp.can_undo,
      can_redo: resp.can_redo,
      pre_render_gate: resp.pre_render_gate,
    };
    if (resp.changed) {
      if (language === 'ko') statusBanner = '실행 취소';
      else statusBanner = tr('실행 취소', 'Undo', '元に戻す');
      void presentAt(playheadFrame);
      void refreshReviewStateSilently();
    }
  }

  async function handleRedo() {
    if (!boot) return;
    const resp = await commitRedo();
    boot = {
      ...boot,
      project: resp.project,
      view_state: resp.view_state,
      hashes: resp.hashes,
      dirty: resp.dirty,
      can_undo: resp.can_undo,
      can_redo: resp.can_redo,
      pre_render_gate: resp.pre_render_gate,
    };
    if (resp.changed) {
      if (language === 'ko') statusBanner = '다시 실행';
      else statusBanner = tr('다시 실행', 'Redo', 'やり直す');
      void presentAt(playheadFrame);
      void refreshReviewStateSilently();
    }
  }

  async function handleSelectAspect(aspectId: string) {
    if (!boot || aspectBusy) return;
    const current = aspectStateFromProject(boot.project);
    if (current.aspect === aspectId && current.width === boot.project.timeline.sequence.width && current.height === boot.project.timeline.sequence.height) return;
    const next = selectAspect(current, aspectId);
    aspectBusy = true;
    recordAiEvent({ SetSequenceFormat: { width: next.width, height: next.height, aspect_ratio: next.aspect } });
    try {
      const resp = await commitManualCommand({
        SetSequenceFormat: {
          width: next.width,
          height: next.height,
          aspect_ratio: next.aspect,
        },
      });
      applyEditOutcome(resp);
      if (boot) {
        statusBanner = `화면 비율 ${next.aspect} · ${next.width}×${next.height} · 미리보기/출력 해상도 반영`;
      }
    } catch (err) {
      statusBanner = `화면 비율 변경 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
    } finally {
      aspectBusy = false;
    }
  }

  function openExportModal() {
    // A blocked gate still opens the modal so its diagnostics and jump actions are reachable.
    fileMenuOpen = false;
    alignOpen = false;
    exportModalOpen = true;
  }

  async function openWeddingExportModal() {
    await handleWorkflowStage('deliver');
    exportModalOpen = true;
  }

  async function runWeddingExport() {
    if (!await handleWeddingAction({ action: 'run_output' })) throw new Error('웨딩 출력 실패');
  }

  function toggleSafeZone15() {
    const visible = !Boolean(safeAreaGuide.visible?.titleSafe);
    setSafeZone15Guide(visible);
  }

  function openExportModalWithRange(range: { startFrame: number; endFrame: number }) {
    exportRange = range;
    openExportModal();
  }

  async function setRangeSelection(next: RangeFrames | null) {
    if (!boot) return;
    const fps = boot.project.timeline.sequence.fps;
    const res = await sendViewIntent({
      intent: next ? { SetRange: rangeToJson(next, fps) } : { SetRange: null },
    });
    if (res.view_state) boot = { ...boot, view_state: res.view_state };
    statusBanner = next
      ? `구간 선택 · ${formatRangeLabel(next, fps)}`
      : '구간 선택 해제';
  }

  function applyRangeEffectAssignments(
    assignments: RangeEffectAssignment[],
    fallbackStrength?: number
  ) {
    if (assignments.length === 0) return;
    const KEY = 'montacut-effect-recipes';
    let all: Record<string, ReturnType<typeof defaultEffectRecipe>> = {};
    try {
      all = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    } catch {
      all = {};
    }
    for (const a of assignments) {
      const base = normalizeEffectRecipe({
        ...defaultEffectRecipe(a.clip_id),
        ...(all[a.clip_id] ?? {}),
      });
      const next = normalizeEffectRecipe({
        ...base,
        clipId: a.clip_id,
        ...(a.style !== undefined
          ? {
              style: a.style,
              styleStrength: a.style_strength ?? fallbackStrength ?? (a.style === '없음' ? 0 : 0.7),
            }
          : {}),
        ...(a.preset !== undefined
          ? {
              preset: a.preset,
              presetStrength: a.preset_strength ?? fallbackStrength ?? 0.7,
            }
          : {}),
      });
      all[a.clip_id] = next;
    }
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch {
      // storage unavailable; render still uses in-memory recipe after reload only if saved
    }
  }

  async function runRangeAction(action: string, payload: Record<string, unknown> = {}) {
    if (!boot || !rangeSelection) return;
    const range = rangeSelection;
    let operations: Array<Record<string, unknown>> = [];
    let extra: Record<string, unknown> = {};
    if (action === 'split') operations = [{ op: 'split' }];
    else if (action === 'delete') operations = [{ op: 'delete', ripple: Boolean(payload.ripple) }];
    else if (action === 'copy') operations = [{ op: 'copy' }];
    else if (action === 'paste') {
      operations = [
        {
          op: 'paste',
          at_frame: playheadFrame,
          ...(typeof payload.track_id === 'string' ? { track_id: payload.track_id } : {}),
        },
      ];
      extra.clipboard = rangeClipboard;
    } else if (action === 'batch') operations = [{ op: 'batch', ...payload }];
    else if (action === 'export') operations = [{ op: 'export' }];
    else return;
    const rangeClipIds = boot.project.timeline.clips
      .filter(
        (c) => c.tl_range.end.num > range.startFrame && c.tl_range.start.num < range.endFrame
      )
      .map((c) => c.clip_id);
    const mmActions = rangeMultiMouseActions(action, payload, rangeClipIds);
    const mmHandle = startMultiMouseEffect(mmActions, {
      category: 'batch',
      label: mmActions[0]?.label ?? '구간 편집',
    });
    const mmT0 = performance.now();
    try {
      const resp = await editRange({
        range: { start_frame: range.startFrame, end_frame: range.endFrame },
        operations,
        ...extra,
        multi_mouse: shouldShowMultiMouse(multiMouseSettings, 'batch')
          ? buildMultiMouseApiOption(multiMouseSettings, 'batch')
          : null,
      });
      completeMultiMouseEffect(mmHandle, performance.now() - mmT0);
      boot = {
        ...boot,
        project: resp.project,
        view_state: resp.view_state,
        hashes: resp.hashes,
        dirty: resp.dirty,
        can_undo: resp.can_undo,
        can_redo: resp.can_redo,
        pre_render_gate: resp.pre_render_gate,
      };
      if (resp.clipboard) rangeClipboard = resp.clipboard;
      if (resp.effect_recipes.length > 0) {
        applyRangeEffectAssignments(
          resp.effect_recipes,
          typeof payload.style_strength === 'number' ? payload.style_strength : undefined
        );
      }
      if (resp.export_range) {
        openExportModalWithRange({
          startFrame: resp.export_range.start_frame,
          endFrame: resp.export_range.end_frame,
        });
      }
      statusBanner =
        action === 'copy'
          ? `구간 복사 완료 (${resp.clipboard?.length ?? 0}클립)`
          : action === 'export'
            ? `구간 출력 준비 F:${range.startFrame}–${range.endFrame}`
            : `구간 편집 완료 (${action} · ${resp.applied.length}단계)`;
      void presentAt(playheadFrame);
    } catch (err) {
      completeMultiMouseEffect(mmHandle, performance.now() - mmT0);
      statusBanner = `구간 편집 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
    }
  }

  async function handleSave(rethrow = false) {
    if (!boot || saveBusy) return;
    saveBusy = true;
    try {
      const res = await saveProjectSnapshot();
      boot = { ...boot, dirty: res.dirty };
      if (language === 'ko') statusBanner = '저장 완료';
      else statusBanner = tr('저장 완료', 'Saved', '保存完了');
    } catch (err) {
      statusBanner = `저장 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'} (미저장 변경 유지)`;
      if (rethrow) throw err;
    } finally {
      saveBusy = false;
    }
  }

  // Astra 02: 프로젝트 JSON 열기. 실패 시 boot를 건드리지 않아 이전 작업이 그대로 남는다.
  async function handleOpenProjectPath(path: string) {
    if (!boot) throw new Error('데스크톱 호스트에 연결되지 않았습니다.');
    const before = summarizeProject(boot);
    const next = await openProjectPath(path);
    applyBootstrap(next);
    const after = summarizeProject(next);
    statusBanner = `열기 완료 · 클립 ${after.clipCount} · 잠금 ${after.lockCount}`;
    return compareProjectSummaries(before, after);
  }

  // Astra 02: 저장소 재개(JSON 재불러오기와 구분). 마지막 저장 세대를 디스크에서 다시 읽는다.
  async function handleResumeStore() {
    if (!boot) throw new Error('데스크톱 호스트에 연결되지 않았습니다.');
    const before = summarizeProject(boot);
    const report = await reopenProjectStore();
    const next = await fetchBootstrap();
    applyBootstrap(next);
    const after = summarizeProject(next);
    statusBanner = `저장소 재개 완료 · 클립 ${after.clipCount} · 잠금 ${after.lockCount}`;
    return compareProjectSummaries(before, after);
  }

  async function handleTransport(
    action:
      | 'j_reverse'
      | 'k_stop'
      | 'l_forward'
      | 'toggle_play'
      | 'step_prev'
      | 'step_next'
      | 'prev_cut'
      | 'next_cut'
  ) {
    if (!boot) return;
    if (action === 'toggle_play') {
      if (isPlaying) {
        isPlaying = false;
        try {
          await controlPlayback({ action: 'pause' });
        } catch (err) {
          statusBanner = `일시정지 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
        }
      } else {
        isPlaying = true;
        playbackRate = 1.0;
        pauseOtherMediaPreviews(null);
        try {
          await controlPlayback({ action: 'play', start_frame: playheadFrame, rate: 1.0 });
        } catch (err) {
          isPlaying = false;
          statusBanner = `재생 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
        }
      }
      return;
    }
    if (action === 'k_stop') {
      isPlaying = false;
      playbackRate = 1.0;
      try {
        await controlPlayback({ action: 'stop' });
      } catch (err) {
        statusBanner = `정지 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
      }
      return;
    }
    if (action === 'j_reverse') {
      isPlaying = true;
      playbackRate = -1.0;
      pauseOtherMediaPreviews(null);
      try {
        await controlPlayback({ action: 'play', start_frame: playheadFrame, rate: -1.0 });
      } catch (err) {
        isPlaying = false;
        statusBanner = `역재생 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
      }
      return;
    }
    if (action === 'l_forward') {
      playbackRate = isPlaying && playbackRate >= 1.0 ? 2.0 : 1.0;
      isPlaying = true;
      pauseOtherMediaPreviews(null);
      try {
        await controlPlayback({ action: 'play', start_frame: playheadFrame, rate: playbackRate });
      } catch (err) {
        isPlaying = false;
        statusBanner = `정방향 재생 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
      }
      return;
    }
    if (action === 'step_prev') {
      isPlaying = false;
      await controlPlayback({ action: 'stop' });
      await seekTo(playheadFrame - 1);
      return;
    }
    if (action === 'step_next') {
      isPlaying = false;
      await controlPlayback({ action: 'stop' });
      await seekTo(playheadFrame + 1);
      return;
    }
    if (action === 'prev_cut' || action === 'next_cut') {
      isPlaying = false;
      await controlPlayback({ action: 'stop' });
      const res = await sendViewIntent({
        intent: { Transport: action === 'prev_cut' ? 'PrevCut' : 'NextCut' },
      });
      if (res.view_state) {
        boot = { ...boot, view_state: res.view_state };
        playheadFrame = res.view_state.playhead.num;
        await presentAt(playheadFrame);
      }
    }
  }

  async function selectBranchSlot(branchId: string | null) {
    if (!boot) return;
    const res = await selectPreviewBranch(branchId);
    if (res.view_state) {
      boot = { ...boot, view_state: res.view_state };
      statusBanner = `고정 A/B 전환: ${branchId ?? '원안'} (개정 변경 0 · playhead=${playheadFrame}f 유지)`;
      if (!branchId) {
        reviewDiffResult = null;
      }
      await presentAt(playheadFrame);
      await refreshReviewStateSilently();
      if (branchId && reviewState) {
        const br = reviewState.branches.find((b) => b.branch_id === branchId);
        const sel =
          reviewState.draft_selections[branchId] ??
          (br ? br.bundles.filter((b) => b.decision !== 'reject').map((b) => b.bundle_id) : []);
        void refreshPreviewDiffSilently(branchId, sel);
      }
    }
  }

  async function handleReviewSolve(opts?: { beat_sync?: boolean; energy_strength?: number }) {
    reviewBusy = true;
    try {
      const resp = await solveReviewCandidates({
        ...(opts?.beat_sync !== undefined ? { beat_sync: opts.beat_sync } : {}),
        ...(opts?.energy_strength !== undefined ? { energy_strength: opts.energy_strength } : {}),
      });
      applyReviewStateSync(resp.state);
      reviewDiffResult = null;
      reviewPanelOpen = true;
      const beatTag = opts?.beat_sync
        ? ` · 비트 동기화 ${Math.round((opts?.energy_strength ?? 0.6) * 100)}%`
        : '';
      statusBanner = `Solver 완료 (${resp.outcome}) · 후보 ${resp.solver_summary.branch_ids.length}개${beatTag}`;
      await presentAt(playheadFrame);
      if (resp.state.preview_branch_id) {
        const sel = resp.state.draft_selections[resp.state.preview_branch_id] ?? [];
        void refreshPreviewDiffSilently(resp.state.preview_branch_id, sel);
      }
    } catch (err) {
      statusBanner = err instanceof Error ? err.message : '후보 생성 실패';
    } finally {
      reviewBusy = false;
    }
  }

  async function handleLoadMvPack() {
    reviewBusy = true;
    try {
      const st = await loadReviewPack({ normalize_initial: true });
      applyReviewStateSync(st);
      reviewDiffResult = null;
      reviewPanelOpen = true;
      statusBanner = `MV-R1 검토 팩 로드 완료 (개정 변경 0)`;
      await presentAt(playheadFrame);
      if (st.preview_branch_id) {
        const sel = st.draft_selections[st.preview_branch_id] ?? [];
        void refreshPreviewDiffSilently(st.preview_branch_id, sel);
      }
    } catch (err) {
      statusBanner = err instanceof Error ? err.message : 'MV-R1 팩 로드 실패';
    } finally {
      reviewBusy = false;
    }
  }

  async function handleReviewRecompare(staleBranchId: string | null) {
    reviewBusy = true;
    try {
      const resp = await recompareReview({
        stale_branch_id: staleBranchId ?? pendingApplyContext?.branchId,
      });
      applyReviewStateSync(resp.state);
      reviewDiffResult = null;
      conflictState = null;
      pendingApplyContext = null;
      statusBanner = `현재 개정 기준 재비교 완료 (${resp.outcome} · 후보 ${resp.solver_summary.branch_ids.length}개)`;
      await presentAt(playheadFrame);
      if (resp.state.preview_branch_id) {
        const sel = resp.state.draft_selections[resp.state.preview_branch_id] ?? [];
        void refreshPreviewDiffSilently(resp.state.preview_branch_id, sel);
      }
    } catch (err) {
      statusBanner = err instanceof Error ? err.message : '재비교 실패';
    } finally {
      reviewBusy = false;
    }
  }

  async function handleReviewPreviewDiff(branchId: string, bundleIds: string[]) {
    reviewBusy = true;
    try {
      const diff = await previewReviewDiff({
        branch_id: branchId,
        selected_bundle_ids: bundleIds,
      });
      reviewDiffResult = diff;
      statusBanner = `Diff 시뮬레이션: ${diff.outcome_kind} (허용 외 diff=${diff.diff_report?.invariants_check.outside_allowed_range_frame_diffs ?? 0})`;
    } catch (err) {
      statusBanner = err instanceof Error ? err.message : 'Diff 시뮬레이션 실패';
    } finally {
      reviewBusy = false;
    }
  }

  async function handleReviewApply(
    branchId: string,
    bundleIds: string[],
    flashRanges: JsonTimeRange[]
  ) {
    if (!boot) return;
    reviewBusy = true;
    try {
      const resp: ReviewApplyHttpResp = await applyReviewBundles({
        branch_id: branchId,
        selected_bundle_ids: bundleIds,
        explicit_flash_confirm_ranges: flashRanges,
        mark_unselected_rejected: true,
      });
      boot = {
        ...boot,
        project: resp.project,
        view_state: resp.view_state,
        hashes: resp.hashes,
        dirty: resp.dirty,
        can_undo: resp.can_undo,
        can_redo: resp.can_redo,
        pre_render_gate: resp.pre_render_gate,
      };
      applyReviewStateSync(resp.state);
      if (resp.outcome_kind === 'Committed') {
        conflictState = null;
        pendingApplyContext = null;
        confirmedFlashKeys = [];
        reviewDiffResult = null;
        statusBanner = '후보 번들 적용 완료 (AI 보호 잠금 등록됨)';
        if (shouldShowMultiMouse(multiMouseSettings, 'ai')) {
          const seq = nextMultiMouseSeq();
          const mmActions = [
            {
              id: `mm-review-${seq}`,
              seq,
              command: 'ReviewApply',
              kind: 'effect',
              label: 'AI 후보 적용',
              actionColor: '',
              clipId: boot.view_state.selected_clip_ids[0] ?? null,
              clipIds: boot.view_state.selected_clip_ids,
              scope: boot.view_state.selected_clip_ids.length > 1 ? 'multi' : 'clip',
              category: 'ai',
            },
          ];
          const handle = startMultiMouseEffect(mmActions, {
            category: 'ai',
            label: 'AI 후보 적용',
          });
          completeMultiMouseEffect(handle, 0);
        }
        await presentAt(playheadFrame);
      } else {
        pendingApplyContext = {
          branchId,
          bundleIds,
          flashRanges: resp.pending_flash_ranges ?? [],
        };
        openConflictModal(
          resp.outcome_kind === 'ReviewPending' ? 'ReviewPending' : 'Rejected',
          resp.diagnostics
        );
        const diag = resp.diagnostics[0];
        statusBanner = `${resp.outcome_kind}: ${
          diag
            ? friendlyConflictMessage(diag.diagnostic.primary_code, diag.detail, conflictMessageLabels)
            : resp.conflict_code ?? 'CONFLICT'
        } (6종 상태 불변)`;
      }
    } catch (err) {
      statusBanner = err instanceof Error ? err.message : '후보 적용 실패';
    } finally {
      reviewBusy = false;
    }
  }

  function jumpMarker(forward: boolean) {
    if (!boot) return;
    const points = [
      ...boot.project.timeline.markers.beats.map((b) => b.time.num),
      ...boot.project.timeline.markers.vocal_sync_anchors.map((a) => a.song_time.num),
      ...boot.project.timeline.markers.reversal_points.map((r) => r.first_frame_time.num),
      ...userMarkers.map((m) => m.startFrame),
    ].sort((a, b) => a - b);
    const target = forward
      ? points.find((f) => f > playheadFrame) ?? points[0]
      : [...points].reverse().find((f) => f < playheadFrame) ?? points[points.length - 1];
    if (target !== undefined) {
      void seekTo(target);
    }
  }

  function selectedOrFirstClip() {
    if (!boot) return null;
    const cid = boot.view_state.selected_clip_ids[0];
    return (
      boot.project.timeline.clips.find((c) => c.clip_id === cid) ??
      boot.project.timeline.clips.find(
        (c) =>
          (c.track_id === (boot?.view_state.selected_track_id ?? 'trk_v1')) &&
          playheadFrame >= c.tl_range.start.num &&
          playheadFrame < c.tl_range.end.num
      ) ??
      null
    );
  }

  function selectedClipIdsForAction(): string[] {
    if (!boot) return [];
    const existing = new Set(boot.project.timeline.clips.map((c) => c.clip_id));
    const selected = boot.view_state.selected_clip_ids.filter((id) => existing.has(id));
    if (selected.length > 0) return selected;
    const fallback = selectedOrFirstClip();
    return fallback ? [fallback.clip_id] : [];
  }

  async function executeAction(actionId: ActionId) {
    if (!boot) return;
    const fps = boot.project.timeline.sequence.fps;
    switch (actionId) {
      case 'ACT-01':
        await handleTransport('toggle_play');
        return;
      case 'ACT-02':
        await handleTransport('j_reverse');
        return;
      case 'ACT-03':
        await handleTransport('k_stop');
        return;
      case 'ACT-04':
        await handleTransport('l_forward');
        return;
      case 'ACT-05':
        await handleTransport('step_prev');
        return;
      case 'ACT-06':
        await handleTransport('step_next');
        return;
      case 'ACT-07':
        await handleTransport('prev_cut');
        return;
      case 'ACT-08':
        await handleTransport('next_cut');
        return;
      case 'AUX-STEP5L':
        await seekTo(playheadFrame - 5);
        return;
      case 'AUX-STEP5R':
        await seekTo(playheadFrame + 5);
        return;
      case 'ACT-09': {
        const res = await sendViewIntent({
          intent: { SetInPoint: makeRationalTime(playheadFrame, fps) },
        });
        if (res.view_state) boot = { ...boot, view_state: res.view_state };
        return;
      }
      case 'ACT-10': {
        const res = await sendViewIntent({
          intent: { SetOutPoint: makeRationalTime(playheadFrame, fps) },
        });
        if (res.view_state) boot = { ...boot, view_state: res.view_state };
        return;
      }
      case 'ACT-11': {
        const resolvedClipId = resolveSplitClipIdAtPlayhead(
          boot.project.timeline.clips,
          boot.view_state.selected_clip_ids,
          boot.view_state.selected_track_id,
          playheadFrame
        );
        const targetClip = resolvedClipId
          ? boot.project.timeline.clips.find((c) => c.clip_id === resolvedClipId) ?? null
          : null;
        const trackId = targetClip?.track_id ?? boot.view_state.selected_track_id ?? 'trk_v1';
        const suffix = Date.now().toString(36);
        await runKeyboardIntent({
          SplitAtPlayhead: {
            track_id: trackId,
            clip_id: resolvedClipId,
            left_clip_id: resolvedClipId ?? `clp_spl_l_${suffix}`,
            right_clip_id: `clp_spl_r_${suffix}`,
          },
        });
        return;
      }
      case 'ACT-14':
      case 'ACT-15':
      case 'ACT-16': {
        const result = buildSourceEditIntent({
          actionId,
          fps,
          assets: boot.project.assets,
          selectedAssetId: sourceAssetId || null,
          sourceRangeFrames,
          inPoint: boot.view_state.in_point,
          outPoint: boot.view_state.out_point,
          playheadFrame,
          selectedTrackId: boot.view_state.selected_track_id,
          selectedClipIds: boot.view_state.selected_clip_ids,
          clips: boot.project.timeline.clips,
          newClipIdSuffix: Date.now().toString(36),
        });
        if (!result.ok) {
          statusBanner = result.message;
          return;
        }
        await runKeyboardIntent(result.intent);
        return;
      }
      case 'ACT-12':
        toolMode = 'select';
        return;
      case 'ACT-13':
        toolMode = 'razor';
        return;
      case 'ACT-17': {
        const ids = selectedClipIdsForAction();
        if (ids.length === 0) return;
        await runCommand({ RangeDelete: { clip_ids: ids, ripple: false } });
        statusBanner = `클립 ${ids.length}개 삭제 (갭 유지)`;
        return;
      }
      case 'ACT-18': {
        const ids = selectedClipIdsForAction();
        if (ids.length === 0) return;
        await runCommand({ RangeDelete: { clip_ids: ids, ripple: true } });
        statusBanner = `클립 ${ids.length}개 리플 삭제`;
        return;
      }
      case 'ACT-19':
      case 'ACT-20': {
        const clp = selectedOrFirstClip();
        if (!clp) return;
        await runKeyboardIntent({
          NudgeTrimEdge: {
            clip_id: clp.clip_id,
            edge: 'End',
            delta_frames: actionId === 'ACT-19' ? -1 : 1,
            ripple: false,
          },
        });
        return;
      }
      case 'ACT-21':
      case 'ACT-22': {
        const clp = selectedOrFirstClip();
        if (!clp) return;
        const right = boot.project.timeline.clips.find(
          (c) => c.track_id === clp.track_id && c.tl_range.start.num === clp.tl_range.end.num
        );
        if (!right) return;
        await runKeyboardIntent({
          NudgeRoll: {
            left_clip_id: clp.clip_id,
            right_clip_id: right.clip_id,
            delta_frames: actionId === 'ACT-21' ? -1 : 1,
          },
        });
        return;
      }
      case 'ACT-23': {
        const nextSnap = !boot.view_state.snap_enabled;
        const res = await sendViewIntent({ intent: { ToggleSnap: nextSnap } });
        if (res.view_state) boot = { ...boot, view_state: res.view_state };
        return;
      }
      case 'ACT-24':
      case 'ACT-25': {
        const next = computeZoomAnchorScroll({
          oldPxPerSec: pxPerSec,
          newPxPerSec: pxPerSec * (actionId === 'ACT-24' ? 1.25 : 0.8),
          oldScrollPx: scrollPx,
          anchorFrame: playheadFrame,
          fps,
          viewportWidthPx: 900,
          maxDurationFrames: boot.project.timeline.sequence.target_duration.num,
        });
        pxPerSec = next.pxPerSec;
        scrollPx = next.scrollPx;
        return;
      }
      case 'ACT-26':
        await handleUndo();
        return;
      case 'ACT-27':
        await handleRedo();
        return;
      case 'ACT-28':
        await handleSave();
        return;
      case 'ACT-29': {
        const clp = selectedOrFirstClip();
        if (!clp) return;
        const hardLock = boot.project.lock_table.find(
          (l) => l.strength === 'HARD_LOCK' && l.scope.clip_ids.includes(clp.clip_id)
        );
        if (hardLock) {
          await runCommand({ UnlockHard: { lock_id: hardLock.lock_id } });
        } else {
          await runCommand({
            LockHard: {
              origin_case: 'DEV-U07A-KEY',
              lock: {
                lock_id: `lck_key_${clp.clip_id}_${Date.now().toString(36)}`,
                lock_code: 'LOCK-04',
                lock_type: 'BOUNDARY_MANUAL',
                strength: 'HARD_LOCK',
                scope: {
                  track_ids: [clp.track_id],
                  clip_ids: [clp.clip_id],
                  tl_range: clp.tl_range,
                  edge_times: [clp.tl_range.start, clp.tl_range.end],
                },
                constraints: {
                  sync_policy: null,
                  anchor_ids: [],
                  tolerance_frames: 0,
                  allow_speed_change: false,
                  allow_ripple_shift: false,
                  guard_adjacent_transition: true,
                  guard_audio_overlap: true,
                  guard_speed_ramp: true,
                  preserve_clip_id: true,
                },
                created_at_rev: boot.project.current_rev,
                created_by: 'human',
                reason: '단축키 Mod+L HARD_LOCK',
              },
            },
          });
        }
        return;
      }
      case 'ACT-30':
        jumpMarker(true);
        return;
      case 'ACT-31': {
        const selectedIds = boot.view_state.selected_clip_ids;
        const selectedClips = boot.project.timeline.clips.filter((c) =>
          selectedIds.includes(c.clip_id)
        );
        const fallback = selectedClips.length === 0 ? selectedOrFirstClip() : null;
        const targets = selectedClips.length > 0 ? selectedClips : fallback ? [fallback] : [];
        if (targets.length === 0) return;
        const ids = targets.map((c) => c.clip_id);
        const allEnabled = targets.every((c) => c.enabled !== false);
        const nextEnabled = !allEnabled;
        await runCommand({ SetClipEnabled: { clip_ids: ids, enabled: nextEnabled } });
        statusBanner = nextEnabled
          ? `클립 ${ids.length}개 활성화`
          : `클립 ${ids.length}개 비활성화`;
        return;
      }
      case 'ACT-32': {
        const ids = selectedClipIdsForAction();
        if (ids.length === 0) return;
        const mmSeq = nextMultiMouseSeq();
        const mmActions = ids.map((id, index) => ({
          id: `mm-dup-${mmSeq}-${index}`,
          seq: mmSeq + index,
          command: 'DuplicateClips',
          kind: 'duplicate',
          label: '클립 복제',
          actionColor: '',
          clipId: id,
          clipIds: [id],
          scope: 'clip',
          category: ids.length > 1 ? 'batch' : 'single',
        }));
        const mmCategory = ids.length > 1 ? 'batch' : 'single';
        const mmHandle = startMultiMouseEffect(mmActions, {
          category: mmCategory,
          label: '클립 복제',
        });
        const mmT0 = performance.now();
        try {
          const resp = await editSelection({
            operations: [{ op: 'duplicate', clip_ids: ids }],
            selected_clip_ids: ids,
            multi_mouse: shouldShowMultiMouse(multiMouseSettings, mmCategory)
              ? buildMultiMouseApiOption(multiMouseSettings, mmCategory)
              : null,
          });
          completeMultiMouseEffect(mmHandle, performance.now() - mmT0);
          boot = {
            ...boot,
            project: resp.project,
            view_state: resp.view_state,
            hashes: resp.hashes,
            dirty: resp.dirty,
            can_undo: resp.can_undo,
            can_redo: resp.can_redo,
            pre_render_gate: resp.pre_render_gate,
          };
          statusBanner = `클립 ${resp.new_clip_ids.length}개 복제`;
          void presentAt(playheadFrame);
          void refreshReviewStateSilently();
        } catch (err) {
          completeMultiMouseEffect(mmHandle, performance.now() - mmT0);
          statusBanner = `클립 복제 실패: ${err instanceof Error ? err.message : '알 수 없는 오류'}`;
        }
        return;
      }
      case 'ACT-33':
        await runAudioDetachAction('detach');
        return;
      case 'ACT-34':
        await runAudioDetachAction('reattach');
        return;
      case 'AUX-PREVMARKER':
        jumpMarker(false);
        return;
      case 'AUX-ESC':
        if (conflictState?.open) {
          await closeConflictModal();
          return;
        }
        if (keymapModalOpen) {
          keymapModalOpen = false;
          timelineFocusEl?.focus();
          return;
        }
        if (rangeSelection) {
          await setRangeSelection(null);
          return;
        }
        if (timelineComponent?.cancelActiveDrag()) {
          await sendViewIntent({ intent: 'CancelDraft' });
          return;
        }
        return;
      case 'REV-ORIG':
        await selectBranchSlot(boot.branch_slots[0]?.branch_id ?? null);
        return;
      case 'REV-A':
        await selectBranchSlot(boot.branch_slots[1]?.branch_id ?? null);
        return;
      case 'REV-B': {
        const slot3 = boot.branch_slots[2];
        if (isDisabledPreviewSlot(slot3)) {
          statusBanner = '단일 해(SingleSolution) — 대체 후보 B 없음';
          return;
        }
        await selectBranchSlot(slot3?.branch_id ?? null);
        return;
      }
      default:
        return;
    }
  }

  function quitApp() {
    void quitApplication().catch(() => {
      if (typeof window !== 'undefined') window.close();
    });
  }

  async function dispatchActionByKeyEvent(ev: {
    code: string;
    shiftKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
  }) {
    if (isQuitShortcut(ev)) {
      quitApp();
      return;
    }
    const act = matchAction(ev, effectiveKeymap, hostOs);
    if (act) {
      await executeAction(act);
    }
  }

  function handleWindowKeydown(ev: KeyboardEvent) {
    // macOS standard app quit works even when a modal or text input has focus.
    if (isQuitShortcut(ev)) {
      ev.preventDefault();
      quitApp();
      return;
    }
    // While any modal is open, modalA11y owns Escape/Tab/focus; block background shortcuts.
    if (conflictState?.open || keymapModalOpen || helpOverlayOpen || exportModalOpen || humanDrawerOpen || projectOpenDialogOpen) {
      return;
    }

    // 단축키 도움말 오버레이: ? (Shift+/) 또는 Cmd/Ctrl+/ — 한 번에 열기.
    if (
      boot &&
      ev.code === 'Slash' &&
      !ev.isComposing &&
      !ev.altKey &&
      (ev.metaKey || ev.ctrlKey || ev.shiftKey) &&
      !(ev.target instanceof HTMLInputElement) &&
      !(ev.target instanceof HTMLTextAreaElement) &&
      !(ev.target instanceof HTMLSelectElement)
    ) {
      ev.preventDefault();
      fileMenuOpen = false;
      moreMenuOpen = false;
      helpOverlayOpen = true;
      return;
    }

    // Astra 02: 파일 열기 (Cmd/Ctrl+O). 입력란·한글 조합 중에는 가로채지 않는다.
    if (
      boot &&
      ev.code === 'KeyO' &&
      (ev.metaKey || ev.ctrlKey) &&
      !ev.isComposing &&
      !(ev.target instanceof HTMLInputElement) &&
      !(ev.target instanceof HTMLTextAreaElement)
    ) {
      ev.preventDefault();
      fileMenuOpen = false;
      projectOpenDialogOpen = true;
      return;
    }

    const guard = evaluateImeKeyGuard(
      {
        code: ev.code,
        key: ev.key,
        keyCode: ev.keyCode,
        isComposing: ev.isComposing,
        metaKey: ev.metaKey,
        ctrlKey: ev.ctrlKey,
        target: ev.target as HTMLElement | null,
      },
      imeState,
      performance.now(),
      hostOs
    );

    if (guard.action === 'delegate_ime') {
      // Never call preventDefault() during IME composition or 30ms ghost window
      return;
    }
    if (guard.action === 'blur_input') {
      (ev.target as HTMLElement | null)?.blur?.();
      timelineFocusEl?.focus();
      return;
    }
    if (guard.action === 'ignore_shortcut' || guard.action === 'commit_input') {
      return;
    }

    // Let focused buttons/links/role=button controls handle native Space/Enter activation.
    if (
      shouldDeferShortcutToInteractiveTarget(
        { code: ev.code, key: ev.key },
        ev.target as HTMLElement | null
      )
    ) {
      return;
    }

    // 미리보기 전/후 분할 토글: Shift+\ (백슬래시) — 미리보기 전용 단축키.
    // 키맵 ActionId를 건드리지 않도록 여기서 직접 처리한다.
    if (
      boot &&
      ev.code === 'Backslash' &&
      ev.shiftKey &&
      !ev.metaKey &&
      !ev.ctrlKey &&
      !ev.altKey &&
      !ev.isComposing &&
      !(ev.target instanceof HTMLInputElement) &&
      !(ev.target instanceof HTMLTextAreaElement) &&
      !(ev.target instanceof HTMLSelectElement)
    ) {
      ev.preventDefault();
      togglePreviewSplit();
      return;
    }

    const action = matchAction(ev, effectiveKeymap, hostOs);
    if (!action) return;
    ev.preventDefault();
    void executeAction(action);
  }

  async function handleSaveKeymap(
    preset: PresetId,
    overrides: Partial<Record<ActionId, KeyBinding | null>>
  ) {
    activePreset = preset;
    keymapOverrides = overrides;
    const doc = createCustomKeymapDoc(preset, overrides);
    try {
      await saveKeymapDoc(doc);
      statusBanner = tr(`키맵 저장 완료 (${PRESET_LABELS[preset]} · 충돌 0)`, `Keymap saved (${PRESET_LABELS[preset]} · 0 conflicts)`, `キーマップ保存完了 (${PRESET_LABELS[preset]} · 競合 0)`);
    } catch {
      statusBanner = tr(`메모리 키맵 전환됨 (${PRESET_LABELS[preset]})`, `In-memory keymap switched (${PRESET_LABELS[preset]})`, `メモリ上のキーマップを切替 (${PRESET_LABELS[preset]})`);
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} ondragover={handleWindowDragOver} ondrop={handleWindowDrop} />

<div class="editor-root" data-testid="montacut-editor-shell">
  <header class="top-toolbar">
    <div class="brand-group">
      <strong class="brand">monta<span>cut</span></strong>
      {#if boot}
        <div class="file-menu-wrap">
          <button
            type="button"
            class="tbtn icon-only"
            aria-haspopup="menu"
            aria-expanded={fileMenuOpen}
            aria-label={tr('파일 메뉴', 'File menu', 'ファイルメニュー')}
            title={tr(`파일 메뉴 (열기 ${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+O · 저장 ${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`, `File menu (Open ${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+O · Save ${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`, `ファイルメニュー (開く ${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+O · 保存 ${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`)}
            data-testid="file-menu-btn"
            onclick={() => (fileMenuOpen = !fileMenuOpen)}
          >
            <EditorIcon name="folder-open" size={16} />
          </button>
          {#if fileMenuOpen}
            <div class="file-menu" role="menu" data-testid="file-menu">
              <button
                type="button"
                role="menuitem"
                data-testid="file-menu-open"
                title={tr(`열기 · 재개 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+O)`, `Open · Resume (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+O)`, `開く · 再開 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+O)`)}
                onclick={() => {
                  fileMenuOpen = false;
                  projectOpenDialogOpen = true;
                }}
              >
                <EditorIcon name="folder-open" size={14} />
                <span>{tr('열기 · 재개…', 'Open · Resume…', '開く · 再開…')}</span>
                <span class="menu-shortcut">{hostOs === 'macos' ? '⌘O' : 'Ctrl+O'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="file-menu-save"
                disabled={saveBusy}
                title={tr(`저장 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`, `Save (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`, `保存 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`)}
                onclick={() => {
                  fileMenuOpen = false;
                  void handleSave();
                }}
              >
                <EditorIcon name="save" size={14} />
                <span>{tr('저장', 'Save', '保存')}</span>
                <span class="menu-shortcut">{hostOs === 'macos' ? '⌘S' : 'Ctrl+S'}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="file-menu-resume"
                title={tr('저장소에서 최근 프로젝트 재개', 'Resume the latest project from storage', 'ストレージから最新プロジェクトを再開')}
                onclick={() => {
                  fileMenuOpen = false;
                  projectOpenDialogOpen = true;
                }}
              >
                <EditorIcon name="history" size={14} />
                <span>{tr('저장소에서 재개…', 'Resume from storage…', 'ストレージから再開…')}</span>
              </button>
            </div>
          {/if}
        </div>
        <span class="project-name" data-testid="project-name" title={projectDisplayName}>
          {projectDisplayName}
        </span>
        <span class="pill project-rev-pill" title={tr('프로젝트 개정', 'Project revision', 'プロジェクト改訂')}>rev {boot.project.current_rev}</span>
        <span class="pill" class:dirty={boot.dirty} data-testid="save-state-pill" title={boot.dirty ? tr('미저장 변경 있음', 'Unsaved changes', '未保存の変更あり') : tr('저장 동기화됨', 'Saved and synced', '保存同期済み')}>
          {boot.dirty ? tr('미저장', 'Unsaved', '未保存') : tr('저장됨', 'Saved', '保存済み')}
        </span>
        {#if weddingActive && weddingGate.blocked}
          <button
            type="button"
            class="pill blocked-pill"
            data-testid="wedding-header-gate-blocked"
            title={weddingGate.reasons.join(' · ')}
            onclick={() => void handleWorkflowStage('deliver')}
          >{tr(`출력 차단 · ${weddingGate.reasons.length}건`, `Export blocked · ${weddingGate.reasons.length}`, `書き出しブロック · ${weddingGate.reasons.length}件`)}</button>
        {:else if weddingActive}
          <span class="pill ok" data-testid="wedding-header-gate-ready" title={tr('W4 출력 준비 완료', 'W4 export ready', 'W4 書き出し準備完了')}>{tr('출력 가능', 'Ready', '書き出し可')}</span>
        {:else if !hasRenderableClips(boot.project)}
          <span
            class="pill empty-pill"
            data-testid="export-empty-pill"
            title={tr('타임라인에 클립이 없어 출력할 수 없습니다', 'No clips on the timeline, so export is unavailable', 'タイムラインにクリップがないため書き出せません')}
          >
            {tr('클립 없음', 'No clips', 'クリップなし')}
          </span>
        {:else if boot.pre_render_gate.ok}
          <span class="pill ok" title={tr('출력 준비 완료', 'Ready to export', '書き出し準備完了')}>{tr('출력 가능', 'Ready', '書き出し可')}</span>
        {:else}
          <button
            type="button"
            class="pill blocked-pill"
            data-testid="export-blocked-btn"
            title={tr('출력 차단 이유와 해결 방법 보기', 'View export block reasons and fixes', '書き出しブロック理由と対処を見る')}
            onclick={() => openExportModal()}
          >
            {tr('출력 차단 · 이유', 'Export blocked · details', '書き出しブロック · 理由')}
          </button>
        {/if}
      {/if}
    </div>

    <div class="status-text" role="status" aria-live="polite" data-testid="status-banner" title={statusBanner}>{statusBanner}</div>

    <div class="toolbar-actions">
      {#if boot}
        <label class="source-picker">
          <span>{tr('소스', 'Source', 'ソース')}</span>
          <select
            class="tselect"
            bind:value={sourceAssetId}
            onchange={() => (sourceRangeFrames = null)}
            aria-label={tr('소스 에셋 선택', 'Select source asset', 'ソースアセットを選択')}
            data-testid="source-asset-select"
          >
            <option value="">{tr('소스 에셋 선택…', 'Select source asset…', 'ソースアセットを選択…')}</option>
            {#each boot.project.assets as asset (asset.asset_id)}
              <option value={asset.asset_id}>{assetRoleLabel(asset.role, language)} · {assetDisplayNames.get(asset.asset_id) ?? tr('미디어', 'Media', 'メディア')}</option>
            {/each}
          </select>
        </label>
        <button
          type="button"
          class="tbtn icon-only"
          disabled={!boot.can_undo}
          onclick={handleUndo}
          aria-label={tr('실행 취소', 'Undo', '元に戻す')}
          title={tr(`실행 취소 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+Z)`, `Undo (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+Z)`, `元に戻す (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+Z)`)}
          data-testid="undo-btn"
        >
          <EditorIcon name="undo" size={16} />
        </button>
        <button
          type="button"
          class="tbtn icon-only"
          disabled={!boot.can_redo}
          onclick={handleRedo}
          aria-label={tr('다시 실행', 'Redo', 'やり直す')}
          title={tr(`다시 실행 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+Shift+Z)`, `Redo (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+Shift+Z)`, `やり直す (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+Shift+Z)`)}
          data-testid="redo-btn"
        >
          <EditorIcon name="redo" size={16} />
        </button>
        <button
          type="button"
          class="tbtn icon-text"
          onclick={() => handleSave()}
          disabled={saveBusy}
          title={tr(`저장 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`, `Save (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`, `保存 (${hostOs === 'macos' ? 'Cmd' : 'Ctrl'}+S)`)}
          data-testid="toolbar-save-btn"
        >
          <EditorIcon name="save" size={15} /> {tr('저장', 'Save', '保存')}
        </button>
        <button
          type="button"
          class="tbtn primary icon-text"
          onclick={() => weddingActive ? void openWeddingExportModal() : openExportModal()}
          disabled={weddingActive && weddingGate.blocked}
          title={weddingActive && weddingGate.blocked ? weddingGate.reasons.join(' · ') : tr('로컬 출력', 'Local export', 'ローカル書き出し')}
          data-testid="open-export-modal-btn"
        >
          <EditorIcon name="export" size={15} /> {tr('출력', 'Export', '書き出し')}
        </button>
        <button
          type="button"
          class="tbtn icon-only"
          aria-label={tr('단축키 도움말', 'Shortcut help', 'ショートカットヘルプ')}
          title={tr(`단축키 도움말 (? / ${hostOs === 'macos' ? 'Cmd+/' : 'Ctrl+/'})`, `Shortcut help (? / ${hostOs === 'macos' ? 'Cmd+/' : 'Ctrl+/'})`, `ショートカットヘルプ (? / ${hostOs === 'macos' ? 'Cmd+/' : 'Ctrl+/'})`)}
          data-testid="shortcut-help-btn"
          onclick={() => (helpOverlayOpen = true)}
        >
          <EditorIcon name="help" size={16} />
        </button>
        <div class="more-menu-wrap">
          <button
            type="button"
            class="tbtn icon-only"
            aria-haspopup="menu"
            aria-expanded={moreMenuOpen}
            aria-label={tr('더보기', 'More', 'その他')}
            title={tr('더보기 (키맵 · 파일 관리 · AI · 후보 검토 · 사람 확인)', 'More (keymap · storage · AI · review · human check)', 'その他 (キーマップ · ファイル管理 · AI · 候補検討 · 人による確認)')}
            data-testid="more-menu-btn"
            onclick={() => (moreMenuOpen = !moreMenuOpen)}
          >
            <EditorIcon name="more" size={16} />
          </button>
          {#if moreMenuOpen}
            <div class="more-menu" role="menu" data-testid="more-menu">
              <button
                type="button"
                role="menuitem"
                title={tr('키맵 설정', 'Keymap settings', 'キーマップ設定')}
                onclick={() => {
                  moreMenuOpen = false;
                  keymapModalOpen = true;
                }}
              >
                <EditorIcon name="keyboard" size={14} />
                <span>{tr('키맵', 'Keymap', 'キーマップ')}: {PRESET_LABELS[activePreset]}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="more-menu-shortcut-help"
                title={tr('단축키 도움말 (? / Cmd+/)', 'Shortcut help (? / Cmd+/)', 'ショートカットヘルプ (? / Cmd+/)')}
                onclick={() => {
                  moreMenuOpen = false;
                  helpOverlayOpen = true;
                }}
              >
                <EditorIcon name="help" size={14} />
                <span>{tr('단축키 도움말', 'Shortcut help', 'ショートカットヘルプ')}</span>
                <span class="menu-shortcut">? / ⌘/</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="more-menu-preview-split"
                title={tr('전후 비교 분할 (Shift+\)', 'Before/after split (Shift+\)', '前後比較分割 (Shift+\)')}
                onclick={() => {
                  moreMenuOpen = false;
                  togglePreviewSplit();
                }}
              >
                <EditorIcon name="compare" size={14} />
                <span>{previewSplit.mode === 'off' ? tr('전후 비교 분할 켜기', 'Turn before/after split on', '前後比較分割をオン') : tr('전후 비교 분할 끄기', 'Turn before/after split off', '前後比較分割をオフ')}</span>
                <span class="menu-shortcut">⇧\</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="open-storage-settings-btn"
                title={tr('파일 관리 · 저장 폴더와 캐시 설정', 'Storage · folders and cache settings', 'ファイル管理 · 保存フォルダとキャッシュ設定')}
                onclick={() => {
                  moreMenuOpen = false;
                  storageModalOpen = true;
                }}
              >
                <EditorIcon name="storage" size={14} />
                <span>{tr('파일 관리', 'Storage', 'ファイル管理')}</span>
              </button>
              <div class="more-row" role="group" aria-label={tr('AI 보기 설정', 'AI view settings', 'AI 表示設定')}>
                <span>{tr('AI 보기', 'AI view', 'AI 表示')}</span>
                <select bind:value={aiViewMode} data-testid="ai-view-mode" aria-label={tr('AI 보기 방식', 'AI view mode', 'AI 表示方式')}>
                  <option value="live">{tr('실시간', 'Live', 'リアルタイム')}</option>
                  <option value="background">{tr('백그라운드', 'Background', 'バックグラウンド')}</option>
                </select>
                <label>{tr('커서', 'Cursors', 'カーソル')} <input type="number" min="1" max="6" bind:value={aiCursorCount} /></label>
                <label>{tr('속도', 'Speed', '速度')} <input type="number" min="0.25" max="4" step="0.25" bind:value={aiSpeed} /></label>
              </div>
              <div
                class="more-row multi-mouse-settings"
                data-testid="multi-mouse-settings"
                role="group"
                aria-label={tr('다중 마우스 편집 효과 설정', 'Multi-mouse edit effect settings', 'マルチマウス編集エフェクト設定')}
              >
                <span>{tr('다중 마우스', 'Multi-mouse', 'マルチマウス')}</span>
                <label class="mm-check">
                  <input
                    type="checkbox"
                    checked={multiMouseSettings.enabled}
                    data-testid="multi-mouse-enabled-toggle"
                    onchange={(e) =>
                      updateMultiMouseSettings({ enabled: e.currentTarget.checked })}
                  /> {tr('켜기', 'On', 'オン')}
                </label>
                <label class="mm-check">
                  <input
                    type="checkbox"
                    checked={multiMouseSettings.ai}
                    disabled={!multiMouseSettings.enabled}
                    data-testid="multi-mouse-ai-toggle"
                    onchange={(e) => updateMultiMouseSettings({ ai: e.currentTarget.checked })}
                  /> AI
                </label>
                <label class="mm-check">
                  <input
                    type="checkbox"
                    checked={multiMouseSettings.batch}
                    disabled={!multiMouseSettings.enabled}
                    data-testid="multi-mouse-batch-toggle"
                    onchange={(e) => updateMultiMouseSettings({ batch: e.currentTarget.checked })}
                  /> {tr('일괄', 'Batch', '一括')}
                </label>
                <label>{tr('속도', 'Speed', '速度')}
                  <input
                    type="number"
                    min="0.25"
                    max="4"
                    step="0.25"
                    value={multiMouseSettings.speed}
                    data-testid="multi-mouse-speed"
                    aria-label={tr('다중 마우스 효과 속도', 'Multi-mouse effect speed', 'マルチマウス効果速度')}
                    oninput={(e) =>
                      updateMultiMouseSettings({ speed: Number(e.currentTarget.value) })}
                  />
                </label>
                <label>{tr('커서', 'Cursors', 'カーソル')}
                  <input
                    type="number"
                    min="1"
                    max="6"
                    step="1"
                    value={multiMouseSettings.cursorCount}
                    data-testid="multi-mouse-cursor-count"
                    aria-label={tr('다중 마우스 커서 수', 'Multi-mouse cursor count', 'マルチマウスカーソル数')}
                    oninput={(e) =>
                      updateMultiMouseSettings({ cursorCount: Number(e.currentTarget.value) })}
                  />
                </label>
                <span class="mm-summary" data-testid="multi-mouse-settings-summary">
                  {multiMouseSettings.enabled
                    ? tr(`${multiMouseSettings.speed}× · ${multiMouseSettings.cursorCount}커서${multiMouseSession ? ' · 재생 중' : ''}`, `${multiMouseSettings.speed}× · ${multiMouseSettings.cursorCount} cursors${multiMouseSession ? ' · playing' : ''}`, `${multiMouseSettings.speed}× · カーソル${multiMouseSettings.cursorCount}${multiMouseSession ? ' · 再生中' : ''}`)
                    : tr('꺼짐', 'Off', 'オフ')}
                </span>
              </div>
              <button
                type="button"
                role="menuitem"
                data-testid="export-ai-recording-btn"
                title={tr('AI 녹화 내보내기', 'Export AI recording', 'AI 録画を書き出す')}
                onclick={() => {
                  moreMenuOpen = false;
                  exportAiRecording();
                }}
                disabled={aiEvents.length === 0}
              >
                <EditorIcon name="record" size={14} />
                <span>{tr('AI 녹화 내보내기', 'Export AI recording', 'AI 録画を書き出す')} ({aiEvents.length})</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-testid="toggle-review-panel-btn"
                title={tr('후보 검토 패널', 'Candidate review panel', '候補検討パネル')}
                onclick={() => {
                  moreMenuOpen = false;
                  reviewPanelOpen = !reviewPanelOpen;
                }}
              >
                <EditorIcon name="review" size={14} />
                <span>{tr('후보 검토', 'Candidate review', '候補検討')}{reviewState && reviewState.branches.length > 0 ? ` · ${reviewState.branches.length}` : ''}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                class="warn-text"
                title={tr('사람 확인 대기 · 시편', 'Human check pending · specimen', '人による確認待ち · 試片')}
                onclick={() => {
                  moreMenuOpen = false;
                  humanDrawerOpen = true;
                }}
              >
                <EditorIcon name="user-check" size={14} />
                <span>{tr('사람 확인 대기 · 시편', 'Human check pending · specimen', '人による確認待ち · 試片')}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                title="/reference (U01)"
                onclick={() => {
                  moreMenuOpen = false;
                  onOpenReference();
                }}
              >
                <EditorIcon name="reference" size={14} />
                <span>/reference (U01)</span>
              </button>
            </div>
          {/if}
        </div>
      {:else}
        <button
          type="button"
          class="tbtn icon-text"
          title="/reference (U01)"
          onclick={onOpenReference}
        >
          <EditorIcon name="reference" size={15} /> /reference (U01)
        </button>
      {/if}
      <button
        type="button"
        class="tbtn icon-only proxy-settings-trigger {proxyTriggerDisplay.state}"
        data-testid="open-proxy-settings-btn"
        data-proxy-state={proxyTriggerDisplay.state}
        aria-label={tr(`자동 프록시 설정 · ${proxyTriggerDisplay.ariaLabel}`, `Auto proxy settings · ${proxyTriggerDisplay.ariaLabel}`, `自動プロキシ設定 · ${proxyTriggerDisplay.ariaLabel}`)}
        title={`${proxyTriggerDisplay.tooltip}${tr(' · 클릭해서 자동 프록시 설정 열기', ' · Click to open auto proxy settings', ' · クリックで自動プロキシ設定を開く')}`}
        onclick={() => (proxyModalOpen = true)}
      >
        <EditorIcon name={proxyTriggerDisplay.icon} size={16} />
        {#if proxyTriggerDisplay.showProgress && proxyTriggerDisplay.progressPercent !== null}
          <span class="proxy-trigger-progress">{proxyTriggerDisplay.progressPercent}%</span>
        {/if}
      </button>
      <LanguageToggleButton
        {language}
        onToggle={() => onLanguageChange(nextLanguage(language))}
      />
    </div>
  </header>

  {#if boot}
    <WorkflowRibbon
      {language}
      workflow={workflowState}
      counts={workflowCountsView}
      busy={workflowBusy}
      boardOpen={workflowBoardOpen}
      weddingOpen={weddingBoardOpen}
      titlePlateOpen={titlePlateOpen}
      safeZone15On={Boolean(safeAreaGuide.visible?.titleSafe)}
      onToggleSafeZone15={toggleSafeZone15}
      onStage={(stage) => void handleWorkflowStage(stage)}
      onToggleBoard={() => void toggleWorkflowBoard()}
      onSeed={() => void handleWorkflowSeed()}
      onToggleWedding={() => void toggleWeddingBoard()}
      onToggleTitlePlate={() => toggleTitlePlatePanel()}
    />
    {#if weddingBoardOpen}
      <div class="board-slot">
      <WeddingBoard
        wedding={weddingState}
        workflow={workflowState}
        busy={weddingBusy}
        stage={workflowState.stage}
        timelineSubtitleCount={boot.project.timeline.subtitles.length}
        gradeMonitorMatches={weddingGradeMonitorMatches}
        safeZone15On={Boolean(safeAreaGuide.visible?.titleSafe)}
        selectedClipId={weddingSelectedClipId}
        selectedSubtitleId={selectedSubtitleId}
        gradeTargetNotice={weddingGradeTarget.notice}
        onApplyGrade={handleApplyWeddingGrade}
        onSubtitleEditing={(editing) => {
          setSafeZone15Guide(editing);
        }}
        onAction={(action) => void handleWeddingAction(action)}
        onClose={() => (weddingBoardOpen = false)}
      />
      </div>
    {/if}
    {#if workflowBoardOpen}
      <div class="board-slot workflow-slot">
      <WorkflowBoard
        workflow={workflowState}
        timelineSlots={workflowTimelineSlots}
        counts={workflowCountsView}
        hoveredSlotId={workflowHoverSlotId}
        activeSlotId={workflowActiveSlotId}
        {playheadFrame}
        busy={workflowBusy}
        outputReady={weddingState.projectId ? !weddingGate.blocked : true}
        deliverGate={weddingState.projectId ? weddingDeliverGate : { ok: true, reasons: [] }}
        onHover={(slotId) => (workflowHoverSlotId = slotId)}
        onSeek={(frame) => void seekTo(frame)}
        onAction={(action) => void handleWorkflowAction(action)}
        onDownloadHandoff={downloadWorkflowHandoff}
        onClose={() => (workflowBoardOpen = false)}
      />
      </div>
    {/if}
    <main class="workspace-grid" class:board-open={weddingBoardOpen || workflowBoardOpen}>
      <div class="upper-row">
        <MediaBin
          project={boot.project}
          {language}
          bind:activeTab={mediaBinTab}
          onTitlePlateActivate={() => (titlePlateOpen = true)}
          {playheadFrame}
          selectedTrackId={boot.view_state.selected_track_id}
          selectedClipIds={boot.view_state.selected_clip_ids}
          {sourceAssetId}
          {sourceRangeFrames}
          onSourceSelect={(assetId) => {
            sourceAssetId = assetId;
            sourceRangeFrames = null;
          }}
          onSourceRangeChange={(range) => (sourceRangeFrames = range)}
          onCommand={runCommand}
          onSelectSubtitle={(subId) => { selectedSubtitleId = subId; showSubtitles = true; }}
          onSoundAlign={(ids) => void openSoundAlign(ids)}
          onImportPaths={(paths) => enqueueExternalDrop(paths, { x: 0, y: 0 }, null)}
          onImportDialog={() => void handleImportDialog()}
          proxyStatuses={proxyStatusMap}
          {isPlaying}
          onPreviewPlaybackStart={() => {
            if (isPlaying) void handleTransport('k_stop');
          }}
          onRelink={async (assetId, path, dryRun, acceptHashMismatch = false) => {
            try {
              const res = await relinkAsset({
                asset_id: assetId,
                candidate_rel_path: path,
                dry_run: dryRun,
                accept_hash_mismatch: acceptHashMismatch,
              });
              if (boot) {
                boot = {
                  ...boot,
                  project: res.project,
                  dirty: res.dirty,
                  pre_render_gate: res.pre_render_gate,
                };
              }
              const assetLabel = assetDisplayNames.get(assetId) ?? '파일';
              statusBanner = dryRun ? `Dry-Run 재연결 검사 완료 (${assetLabel})` : acceptHashMismatch ? `해시·타임베이스 갱신 재연결 커밋 완료 (${assetLabel})` : `원본 재연결 커밋 완료 (${assetLabel})`;
            } catch (err) {
              statusBanner = err instanceof Error ? err.message : '재연결 거부';
            }
          }}
        />

        <ViewerPanel
          {language}
          project={boot.project}
          viewState={boot.view_state}
          {playheadFrame}
          previewFrame={toolMode === 'razor' ? (hoverScrubFrame ?? dragPreviewFrame) : dragPreviewFrame}
          previewFrameKind={toolMode === 'razor' && hoverScrubFrame !== null ? 'hover' : dragPreviewFrame !== null ? 'drag' : null}
          detachedVisible={boot.detached_visible}
          surfaceMode={boot.surface_mode}
          {isPlaying}
          {playbackRate}
          {decodeMs}
          {presentMs}
          {avDriftMs}
          {cacheHit}
          scrubCacheEnabled={boot.scrub_cache_enabled}
          {showSafeArea}
          {showTimecode}
          {showSubtitles}
          {previewSplit}
          onTogglePreviewSplit={(mode: PreviewSplitMode) => togglePreviewSplit(mode)}
          onPreviewSplitModeChange={(mode: PreviewSplitMode) => setPreviewSplitMode(mode)}
          onPreviewSplitRatioChange={(ratio: number) => setPreviewSplitRatio(ratio)}
          branchSlots={boot.branch_slots}
          keymap={effectiveKeymap}
          {hostOs}
          previewWarning={reviewState?.preview_warning ?? null}
          selQuery={activeSelQuery}
          previewRevisionSuffix={`${titlePlateRev}:${titlePlateStore.mutationTick}`}
          onPreviewStatus={handlePreviewStatus}
          onTransport={handleTransport}
          onSetIn={() => executeAction('ACT-09')}
          onSetOut={() => executeAction('ACT-10')}
          safeAreaGuide={safeAreaGuide}
          onToggleSafeAreaGuideLayer={handleToggleSafeAreaGuideLayer}
          onToggleOverlay={(which: 'safe' | 'tc' | 'sub') => {
            if (which === 'safe') showSafeArea = !showSafeArea;
            else if (which === 'tc') showTimecode = !showTimecode;
            else showSubtitles = !showSubtitles;
            void presentAt(playheadFrame);
          }}
          onToggleDetached={async () => {
            if (!boot) return;
            const res = await toggleDetachedWindow(!boot.detached_visible);
            const nextMode =
              res.surface_mode ?? (res.detached_visible ? 'detached' : 'embedded');
            boot = {
              ...boot,
              detached_visible: res.detached_visible,
              surface_mode: nextMode,
            };
            if (nextMode === 'detached') {
              void presentAt(playheadFrame);
            }
          }}
          onFocusMain={() => sendWindowAction('focus_main')}
          onSelectBranch={selectBranchSlot}
          onSelectAspect={handleSelectAspect}
          {aspectBusy}
          visualizerEnabled={visualizerSettings.enabled}
          visualizerOptions={visualizerSettings.options}
          visualizerSequence={visualizerSequence}
          onVisualizerRectChange={updateVisualizerRect}
          onToggleVisualizer={toggleVisualizerEnabled}
        />

        <InspectorPanel
          project={boot.project}
          {language}
          selectedClipIds={boot.view_state.selected_clip_ids}
          {sourceAssetId}
          {sourceRangeFrames}
          {selectedSubtitleId}
          {selectedBeatId}
          {playheadFrame}
          preRenderGate={boot.pre_render_gate}
          gateOverride={weddingActive ? { ok: !weddingGate.blocked, reasons: weddingGate.reasons } : null}
          registryEnabled={!weddingActive}
          onCommand={runCommand}
          onOutcome={applyEditOutcome}
          onOpenExport={() => openExportModal()}
          onReplaceSelected={() => executeAction('ACT-16')}
          onSelectSubtitle={(subId) => { selectedSubtitleId = subId; showSubtitles = true; }}
          onStatusError={(msg) => (statusBanner = msg)}
          onImeCompositionStart={() => onCompositionStart(imeState)}
          onImeCompositionEnd={() => onCompositionEnd(imeState, performance.now())}
          onBeatEditApplied={applyBeatEditResp}
          multiMouseOption={shouldShowMultiMouse(multiMouseSettings, 'ai')
            ? buildMultiMouseApiOption(multiMouseSettings, 'ai')
            : null}
          visualizerSettings={visualizerSettings}
          visualizerSequence={visualizerSequence}
          visualizerAnalysisStatus={visualizerAnalysisStatus}
          visualizerAnalysisText={visualizerAnalysisText}
          visualizerRenderBusy={visualizerRenderBusy}
          visualizerRenderStatus={visualizerRenderStatus}
          onVisualizerSettingsChange={updateVisualizerSettings}
          onVisualizerRender={handleVisualizerRender}
          {userMarkers}
          totalFrames={userMarkerTotalFrames}
          onUserMarkersChange={handleUserMarkersChange}
          onSeek={seekTo}
        />
      </div>

      <CandidateReviewPanel
        open={reviewPanelOpen}
        {reviewState}
        selectedBranchId={boot.view_state.preview_branch_id}
        selectedBundleIds={activeReviewSelectionIds}
        diffResult={reviewDiffResult}
        {confirmedFlashKeys}
        busy={reviewBusy}
        onClose={() => {
          reviewPanelOpen = false;
          timelineFocusEl?.focus();
        }}
        onSolve={handleReviewSolve}
        onLoadMvPack={handleLoadMvPack}
        onRecompare={handleReviewRecompare}
        onSelectBranch={selectBranchSlot}
        onSelectionChange={async (branchId, nextIds) => {
          if (reviewState) {
            reviewState = {
              ...reviewState,
              draft_selections: { ...reviewState.draft_selections, [branchId]: nextIds },
            };
          }
          await handleReviewPreviewDiff(branchId, nextIds);
          await presentAt(playheadFrame);
        }}
        onSetDecision={async (branchId, bundleId, decision) => {
          reviewBusy = true;
          try {
            const st = await setBundleDecision({ branch_id: branchId, bundle_id: bundleId, decision });
            applyReviewStateSync(st);
            await presentAt(playheadFrame);
          } finally {
            reviewBusy = false;
          }
        }}
        onToggleFlashConfirm={(key) => {
          confirmedFlashKeys = confirmedFlashKeys.includes(key)
            ? confirmedFlashKeys.filter((k) => k !== key)
            : [...confirmedFlashKeys, key];
        }}
        onPreviewDiff={handleReviewPreviewDiff}
        onApply={handleReviewApply}
        onRejectBranch={async (branchId) => {
          reviewBusy = true;
          try {
            const st = await rejectReviewBranch({ branch_id: branchId });
            applyReviewStateSync(st);
            statusBanner = `후보 거부 기록 완료 (${branchId} · state_hash 불변)`;
            await presentAt(playheadFrame);
          } finally {
            reviewBusy = false;
          }
        }}
      />

      <AudioAlignModal open={alignOpen} plan={alignPlan} busy={alignBusy} error={alignError}
        clipLabel={clipLabelForStatus}
        canUndo={alignUndoPlan !== null}
        onMainTrackChange={(i) => void openSoundAlign(alignClipIds, i)}
        onApply={() => void applySoundAlign()} onUndo={() => void undoSoundAlign()}
        onClose={() => (alignOpen = false)} />
      <TimelineDom
        {language}
        bind:this={timelineComponent}
        bind:focusRef={timelineFocusEl}
        project={boot.project}
        weddingSlots={workflowTimelineSlots}
        {playheadFrame}
        inFrame={boot.view_state.in_point ? boot.view_state.in_point.num : null}
        outFrame={boot.view_state.out_point ? boot.view_state.out_point.num : null}
        selectedClipIds={boot.view_state.selected_clip_ids}
        selectedTrackId={boot.view_state.selected_track_id}
        snapEnabled={boot.view_state.snap_enabled}
        overlapMode={boot.project.timeline.overlap_mode === true}
        snapToleranceFrames={boot.view_state.snap_tolerance_frames}
        {toolMode}
        {pxPerSec}
        {scrollPx}
        {reviewState}
        previewBranchId={boot.view_state.preview_branch_id}
        selectedReviewBundleIds={activeReviewSelectionIds}
        {reviewDiffResult}
        visualizerEnergy={visualizerEnergy}
        visualizerFramesPerSec={visualizerFps}
        visualizerBeatTimes={visualizerBeats}
        titlePlates={titlePlateStore.plates}
        titleLayerEnabled={titlePlateStore.layerEnabled}
        titleActiveId={titlePlateStore.activeId}
        onSelectTitlePlate={(id) => {
          titlePlateOpen = true;
          mediaBinTab = 'text';
          const p = titlePlateStore.plates.find((x) => x.id === id);
          if (p) titlePlateStore.selectPlate(p);
        }}
        {userMarkers}
        onSeek={seekTo}
        onHoverScrub={(frame) => {
          hoverScrubFrame = frame;
          if (boot && (boot.surface_mode === 'detached' || boot.detached_visible)) {
            void presentAt(frame ?? playheadFrame);
          }
        }}
        onSelectClips={async (ids) => {
          const seq = ++selectionClipSeq;
          // Apply selection optimistically so a late view-intent response cannot
          // reset the inspector tab after the user already switched tabs.
          if (boot) {
            boot = {
              ...boot,
              view_state: { ...boot.view_state, selected_clip_ids: ids },
            };
          }
          const res = await sendViewIntent({ intent: { SelectClips: ids } });
          if (seq !== selectionClipSeq) return;
          if (res.view_state && boot) {
            boot = {
              ...boot,
              view_state: { ...res.view_state, selected_clip_ids: ids },
            };
          }
        }}
        onSelectTrack={async (trackId) => {
          if (boot) {
            boot = {
              ...boot,
              view_state: { ...boot.view_state, selected_track_id: trackId },
            };
          }
          const res = await sendViewIntent({ intent: { SelectTrack: trackId } });
          if (res.view_state && boot) {
            boot = {
              ...boot,
              view_state: {
                ...res.view_state,
                selected_track_id: trackId,
                selected_clip_ids: boot.view_state.selected_clip_ids,
              },
            };
          }
        }}
        onSelectSubtitle={(subId) => {
          selectedSubtitleId = subId;
          showSubtitles = true;
        }}
        onSelectBeat={(beatId) => {
          selectedBeatId = beatId;
        }}
        onZoomScrollChange={(nextPps, nextScroll) => {
          pxPerSec = nextPps;
          scrollPx = nextScroll;
        }}
        onPointerIntent={runPointerIntent}
        onSoundAlign={(ids) => void openSoundAlign(ids)}
        onCommand={runCommand}
        onPreviewImpact={previewManualImpact}
        onDragDraftUpdate={(clipId, targetFrame) => {
          if (!boot) return;
          if (targetFrame === null) {
            dragPreviewFrame = null;
            void sendViewIntent({ intent: 'CancelDraft' });
          } else {
            dragPreviewFrame = targetFrame;
            void sendViewIntent({
              intent: {
                UpdateDragPreview: {
                  clip_id: clipId,
                  target_time: makeRationalTime(targetFrame, boot.project.timeline.sequence.fps),
                },
              },
            });
          }
        }}
        onToolModeChange={(m) => (toolMode = m)}
        onToggleSnap={() => executeAction('ACT-23')}
        onToggleOverlapMode={() => void toggleOverlapMode()}
        {rangeSelection}
        onRangeChange={(range) => void setRangeSelection(range)}
        onEffectiveRangeChange={(range) => (liveRangeSelection = range)}
        keymap={effectiveKeymap}
        {hostOs}
        onSplitAtPlayhead={() => void executeAction('ACT-11')}
        onDeleteRipple={() => void executeAction('ACT-18')}
        onReplaceSelected={(clipIds) => void replaceSelectedFromContext(clipIds)}
        onDuplicateSelected={(clipIds) => void duplicateSelectedFromContext(clipIds)}
        onDetachAudio={(clipIds) => void runAudioDetachAction('detach', clipIds)}
        onReattachAudio={(clipIds) => void runAudioDetachAction('reattach', clipIds)}
      />
    </main>

    <EditorStatusBar
      {language}
      project={boot.project}
      {playheadFrame}
      selectedClipIds={boot.view_state.selected_clip_ids}
      rangeSelection={statusRangeSelection}
      rangeClipboardAvailable={Boolean(rangeClipboard && rangeClipboard.length > 0)}
      onRangeChange={(range) => void setRangeSelection(range)}
      onRangeAction={(action, payload) =>
        void runRangeAction(action, (payload ?? {}) as Record<string, unknown>)}
      onSplitAtPlayhead={() => void executeAction('ACT-11')}
      onDeleteRipple={() => void executeAction('ACT-18')}
      {proxyStatus}
    />

    {#if conflictState}
      <ConflictModal
        open={conflictState.open}
        kind={conflictState.kind}
        diagnostics={conflictState.diagnostics}
        assets={boot.project.assets}
        hashes={boot.hashes}
        pendingFlashRanges={pendingApplyContext?.flashRanges ?? []}
        canRecompare={Boolean(pendingApplyContext || reviewState?.branches.some((b) => b.stale))}
        busy={reviewBusy}
        onConfirmFlashApply={(ranges) => {
          if (!pendingApplyContext) return;
          void handleReviewApply(
            pendingApplyContext.branchId,
            pendingApplyContext.bundleIds,
            ranges
          );
        }}
        onRecompare={() => {
          void handleReviewRecompare(pendingApplyContext?.branchId ?? null);
        }}
        onClose={closeConflictModal}
      />
    {/if}

    <MultiMouseOverlay
      session={multiMouseSession}
      showTrail={multiMouseSettings.showTrail}
      clipLabel={clipLabelForStatus}
      onSkip={skipMultiMouse}
    />
    <AiLiveOverlay mode={aiViewMode} cursorCount={aiCursorCount} speed={aiSpeed} events={aiEvents} clipLabel={clipLabelForStatus} />
    <StorageSettingsModal {language} open={storageModalOpen} onClose={() => (storageModalOpen = false)} />
    <ProxySettingsModal {language} assets={boot.project.assets} open={proxyModalOpen} onClose={() => (proxyModalOpen = false)} />
    <KeymapSettingsModal
      {language}
      open={keymapModalOpen}
      preset={activePreset}
      overrides={keymapOverrides}
      onApply={handleSaveKeymap}
      onClose={() => {
        keymapModalOpen = false;
      }}
    />

    <ShortcutHelpOverlay
      open={helpOverlayOpen}
      keymap={effectiveKeymap}
      {hostOs}
      {language}
      presetLabel={PRESET_LABELS[activePreset]}
      onClose={() => {
        helpOverlayOpen = false;
      }}
    />

    <ProjectOpenDialog
      open={projectOpenDialogOpen}
      current={summarizeProject(boot)}
      onSave={() => handleSave(true)}
      onOpenPath={handleOpenProjectPath}
      onResumeStore={handleResumeStore}
      onClose={() => {
        projectOpenDialogOpen = false;
      }}
    />

    <ExportModal
      open={exportModalOpen}
      preRenderGate={boot.pre_render_gate}
      defaultOutDir={boot.out_dir ?? ''}
      projectId={boot.project.project_id}
      projectName={projectDisplayName}
      assets={boot.project.assets}
      projectFps={Math.round(boot.fps_float || 30)}
      {language}
      sequenceKind={boot.project.timeline.sequence.kind}
      projectAspect={boot.project.timeline.sequence.aspect_ratio}
      projectWidth={boot.project.timeline.sequence.width}
      projectHeight={boot.project.timeline.sequence.height}
      clips={boot.project.timeline.clips}
      weddingGate={weddingActive ? weddingGate : null}
      onWeddingExport={runWeddingExport}
      subtitleCount={boot.project.timeline.subtitles.length}
      range={exportRange}
      onClose={() => {
        exportModalOpen = false;
        exportRange = null;
      }}
      onJumpToDiagnostic={async (frame, clipId) => {
        exportModalOpen = false;
        if (clipId) {
          const res = await sendViewIntent({ intent: { SelectClips: [clipId] } });
          if (res.view_state && boot) boot = { ...boot, view_state: res.view_state };
        }
        await seekTo(frame);
        statusBanner = `출력 차단 문제 위치로 이동: ${frame}f${clipId ? ` · ${clipDisplayNames.get(clipId) ?? '클립'}` : ''}`;
      }}
      onRendered={(res) => {
        statusBanner = res.ok ? '로컬 출력 완료' : '로컬 출력 차단/실패';
      }}
    />

    <HumanCheckDrawer
      open={humanDrawerOpen}
      checks={boot.pending_human_checks}
      u08Checks={boot.u08_human_checks ?? []}
      u10Checks={boot.u10_human_checks ?? []}
      u11Checks={boot.u11_human_checks ?? []}
      u12Checks={boot.u12_human_checks ?? []}
      hashes={boot.hashes}
      sequenceKind={boot.project.timeline.sequence.kind}
      playheadFrame={playheadFrame}
      avDriftMs={avDriftMs}
      decodeMs={decodeMs}
      presentMs={presentMs}
      isPlaying={isPlaying}
      showSafeArea={showSafeArea}
      onToggleSafeArea={() => {
        showSafeArea = !showSafeArea;
        void presentAt(playheadFrame);
      }}
      onToggleReferencePlay={async () => {
        if (isPlaying) {
          await controlPlayback({ action: 'stop' });
          isPlaying = false;
        } else {
          pauseOtherMediaPreviews(null);
          await controlPlayback({
            action: 'play',
            start_frame: playheadFrame,
            rate: 1.0,
            duration_frames: 1800,
          });
          isPlaying = true;
        }
      }}
      onLoadSpecimen={async (kind) => {
        try {
          const next = await loadSpecimen(kind);
          applyBootstrap(next);
        } catch (err) {
          statusBanner = err instanceof Error ? err.message : '시편 로드 실패';
        }
      }}
      onClose={() => {
        humanDrawerOpen = false;
      }}
    />
  {:else if bootLoading}
    <div class="boot-skeleton" role="status" aria-live="polite" data-testid="boot-skeleton">
      <div class="boot-skel-toolbar">
        <span class="skel skel-brand"></span>
        <span class="skel skel-pill"></span>
        <span class="skel skel-pill wide"></span>
        <span class="skel skel-pill"></span>
      </div>
      <div class="boot-skel-upper">
        <div class="skel skel-panel"></div>
        <div class="skel skel-panel viewer"></div>
        <div class="skel skel-panel"></div>
      </div>
      <div class="boot-skel-timeline">
        <span class="skel skel-line"></span>
        <span class="skel skel-track"></span>
        <span class="skel skel-track short"></span>
      </div>
      <span class="boot-skel-label">{tr('마지막 작업을 불러오는 중…', 'Loading your last session…', '前回の作業を読み込み中…')}</span>
    </div>
  {:else}
    <div class="offline-host-card">
      <h2>{tr('Montacut 수동 편집기 호스트 대기 중', 'Waiting for the Montacut editor host', 'Montacut エディターホスト待機中')}</h2>
      <p>
        {tr('이 화면은 Rust', 'This screen connects over HTTP/WS to the Rust', 'この画面は Rust')} <code>montacut_desktop</code> {tr('실창 호스트(`desktop/`)와 HTTP/WS로 연결되어 동작합니다.', 'desktop host (`desktop/`).', 'デスクトップホスト（`desktop/`）に HTTP/WS で接続して動作します。')}
      </p>
      {#if loadError}
        <pre>{loadError}</pre>
      {/if}
      <div class="footer-note">
        <span>{tr('현재', 'Now', '現在')} {formatTimecode(0, { num: 30, den: 1 })}</span>
        <button type="button" class="tbtn primary" onclick={onOpenReference}>
          {tr('U01 /reference 화면 보기', 'View U01 /reference screen', 'U01 /reference 画面を見る')}
        </button>
      </div>
    </div>
  {/if}
</div>

<style>
  .editor-root {
    position: relative;
    height: 100vh;
    width: 100vw;
    display: flex;
    flex-direction: column;
    background: var(--mc-neutral-950, #0a0c0f);
    color: var(--mc-text, #e9edf2);
    overflow: hidden;
  }
  .top-toolbar {
    position: relative;
    z-index: 66;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 5px 10px;
    min-height: 42px;
    background: var(--mc-neutral-850, #15191e);
    border-bottom: 1px solid var(--mc-border, #2e3641);
    gap: 8px;
  }
  .brand-group,
  .toolbar-actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: nowrap;
    min-width: 0;
  }
  .brand-group {
    flex: none;
  }
  .toolbar-actions {
    flex: none;
  }
  .brand {
    font-size: 14px;
    color: #f8fafc;
    margin-right: 4px;
  }
  .brand span {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .pill {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    border: 1px solid var(--mc-border, #2e3641);
  }
  .pill.dirty {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .pill.ok {
    background: var(--mc-ok-soft, rgba(87, 201, 138, 0.12));
    border-color: rgba(87, 201, 138, 0.4);
    color: var(--mc-ok, #57c98a);
  }
  .pill.empty-pill {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    border: 1px solid var(--mc-border, #2e3641);
  }
  .project-name {
    font-size: 12px;
    font-weight: 600;
    color: #f8fafc;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .blocked-pill {
    border: 1px solid rgba(239, 107, 107, 0.45);
    background: var(--mc-danger-soft, rgba(239, 107, 107, 0.12));
    color: var(--mc-danger, #ef6b6b);
    cursor: pointer;
  }
  .blocked-pill:focus-visible {
    outline: 2px solid var(--mc-danger, #ef6b6b);
    outline-offset: 1px;
  }
  .file-menu-wrap,
  .more-menu-wrap {
    position: relative;
  }
  .more-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 61;
    width: 252px;
    display: grid;
    gap: 2px;
    background: #1a2233;
    border: 1px solid #3b4c6b;
    border-radius: 8px;
    padding: 5px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
  }
  .more-menu > button {
    background: transparent;
    border: 0;
    color: #e2e8f0;
    text-align: left;
    font-size: 12px;
    padding: 7px 9px;
    border-radius: 5px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .more-menu > button > span:first-of-type,
  .file-menu button > span:first-of-type {
    flex: 1 1 auto;
    min-width: 0;
  }
  .menu-shortcut {
    flex: none;
    margin-left: auto;
    font-size: 10px;
    color: #8fa0b8;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .more-menu > button:hover:not(:disabled),
  .more-menu > button:focus-visible {
    background: #263145;
    outline: none;
  }
  .more-menu > button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .more-menu > button.warn-text {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .more-row {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 6px;
    align-items: center;
    font-size: 11px;
    color: #94a3b8;
    padding: 6px 9px;
    border-top: 1px solid #2b384e;
    border-bottom: 1px solid #2b384e;
    margin: 3px 0;
  }
  .more-row select,
  .more-row input {
    background: #0d1118;
    color: #e2e8f0;
    border: 1px solid #2e3b52;
    border-radius: 4px;
    padding: 2px 4px;
    font-size: 11px;
    width: 100%;
  }
  .more-row label {
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  .more-row.multi-mouse-settings {
    grid-template-columns: auto 1fr 1fr;
    gap: 5px 7px;
    border-bottom-color: #3b4c6b;
  }
  .more-row.multi-mouse-settings > span:first-child {
    grid-column: 1 / -1;
    color: #cbd5e1;
    font-weight: 700;
  }
  .more-row .mm-check input[type='checkbox'] {
    width: auto;
    accent-color: var(--mc-tungsten-amber, #f2a33c);
  }
  .more-row .mm-summary {
    grid-column: 1 / -1;
    color: #7dd3fc;
    font-size: 10px;
  }
  .file-menu {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 60;
    min-width: 210px;
    display: grid;
    background: #1a2233;
    border: 1px solid #3b4c6b;
    border-radius: 8px;
    padding: 4px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
  }
  .file-menu button {
    background: transparent;
    border: 0;
    color: #e2e8f0;
    text-align: left;
    font-size: 12px;
    padding: 7px 9px;
    border-radius: 5px;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .file-menu button:hover:not(:disabled),
  .file-menu button:focus-visible {
    background: #263145;
    outline: none;
  }
  .file-menu button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .status-text {
    flex: 1 1 auto;
    min-width: 0;
    text-align: center;
    font-size: 11px;
    color: var(--mc-text-muted, #9aa5b1);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tbtn {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 4px 9px;
    font-size: 11px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    white-space: nowrap;
  }
  .tbtn:hover:not(:disabled) {
    background: var(--mc-neutral-700, #252c35);
  }
  .tbtn.icon-only {
    min-width: 30px;
    min-height: 30px;
    padding: 0;
  }
  .tbtn.icon-text {
    padding: 4px 10px;
  }
  .tbtn.primary {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
    font-weight: 700;
  }
  .tbtn.primary:hover:not(:disabled) {
    background: var(--mc-tungsten-amber-hover, #ffb956);
    border-color: var(--mc-tungsten-amber-hover, #ffb956);
  }
  .tbtn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .source-picker {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: #94a3b8;
  }
  .tselect {
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: 5px;
    padding: 3px 6px;
    font-size: 11px;
    max-width: 250px;
  }
  .workspace-grid {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-rows: minmax(290px, 52%) 1fr;
  }
  .workspace-grid.board-open {
    grid-template-rows: minmax(100px, 1fr) minmax(300px, 48%);
  }
  .board-slot {
    position: relative;
    flex: 0 1 auto;
    min-height: 0;
    max-height: min(34vh, 420px);
    overflow: auto;
  }
  .board-slot > :global(.wedding-board),
  .board-slot > :global(.workflow-board) {
    position: relative;
    top: auto;
    left: auto;
    right: auto;
    z-index: auto;
    max-height: min(34vh, 420px);
    overflow: auto;
    box-shadow: none;
  }
  .board-slot.workflow-slot {
    max-height: min(45vh, 500px);
  }
  .board-slot.workflow-slot > :global(.workflow-board) {
    max-height: min(45vh, 500px);
  }
  .upper-row {
    display: grid;
    grid-template-columns: 280px 1fr 310px;
    min-height: 0;
  }
  .boot-skeleton {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0 8px 8px;
    background: #0b0f17;
  }
  .boot-skel-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 42px;
    padding: 5px 10px;
    margin: 0 -8px;
    background: #131924;
    border-bottom: 1px solid #263145;
  }
  .boot-skel-upper {
    flex: 0 0 46%;
    min-height: 290px;
    display: grid;
    grid-template-columns: 280px 1fr 310px;
    gap: 8px;
  }
  .boot-skel-timeline {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px;
    background: #0e131c;
    border-top: 1px solid #263042;
  }
  .skel {
    display: block;
    border-radius: 6px;
    background: linear-gradient(90deg, #141b28 0%, #1d2738 50%, #141b28 100%);
    background-size: 200% 100%;
    animation: boot-skel-pulse 1.4s ease-in-out infinite;
  }
  .skel-brand {
    width: 86px;
    height: 18px;
  }
  .skel-pill {
    width: 56px;
    height: 16px;
    border-radius: 999px;
  }
  .skel-pill.wide {
    width: 108px;
  }
  .skel-panel {
    min-height: 0;
    border-radius: 8px;
    background-color: #101622;
    border: 1px solid #1f2a3d;
  }
  .skel-panel.viewer {
    background-color: #0d121c;
  }
  .skel-line {
    width: 38%;
    height: 12px;
  }
  .skel-track {
    width: 72%;
    height: 48px;
  }
  .skel-track.short {
    width: 52%;
  }
  .boot-skel-label {
    position: absolute;
    left: 50%;
    top: 46%;
    transform: translate(-50%, -50%);
    padding: 7px 12px;
    border-radius: 999px;
    background: #131a26;
    border: 1px solid #2b384e;
    color: var(--mc-tungsten-amber, #f2a33c);
    font-size: 11px;
  }
  @keyframes boot-skel-pulse {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .skel { animation: none; }
  }
  .offline-host-card {
    margin: 48px auto;
    width: min(620px, 90vw);
    background: #131a26;
    border: 1px solid #2b384e;
    border-radius: 10px;
    padding: 20px;
  }
  .offline-host-card pre {
    background: #090d14;
    border: 1px solid #3f1d22;
    color: #fca5a5;
    padding: 10px;
    border-radius: 6px;
    font-size: 11px;
    white-space: pre-wrap;
  }
  .footer-note {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 12px;
  }

  /* Small desktop windows (e.g. 900x700): keep the three-column workspace and
     timeline in the first screen instead of stacking the whole editor. */
  @media (max-width: 1100px) {
    .top-toolbar {
      flex-wrap: wrap;
      align-items: flex-start;
      padding: 4px 8px;
      gap: 4px 8px;
    }
    .brand-group,
    .toolbar-actions {
      flex: 1 1 auto;
      flex-wrap: wrap;
    }
    .toolbar-actions {
      justify-content: flex-end;
    }
    .status-text {
      order: 3;
      flex: 1 1 100%;
      white-space: normal;
      overflow: visible;
      text-overflow: clip;
    }
    .project-name {
      max-width: 160px;
    }
    .tselect {
      max-width: 150px;
    }
    .workspace-grid {
      grid-template-rows: minmax(230px, 44%) 1fr;
    }
    .upper-row {
      grid-template-columns: 200px minmax(0, 1fr) 240px;
    }
    .boot-skel-upper {
      grid-template-columns: 200px minmax(0, 1fr) 240px;
    }
  }

  @media (max-width: 720px) {
    .boot-skel-upper {
      display: flex;
      flex-direction: column;
    }
    .boot-skel-upper .skel-panel {
      min-height: 180px;
    }
    .editor-root {
      width: 100%;
      height: auto;
      min-height: 100vh;
      overflow-x: hidden;
      overflow-y: visible;
    }
    .top-toolbar {
      flex-wrap: wrap;
      align-items: flex-start;
    }
    .brand-group,
    .toolbar-actions {
      width: 100%;
      flex-wrap: wrap;
    }
    .status-text {
      order: 3;
      flex: 1 1 100%;
      white-space: normal;
      overflow: visible;
      text-overflow: clip;
    }
    .workspace-grid {
      flex: none;
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .upper-row {
      display: flex;
      flex-direction: column;
    }
    .upper-row > :global(.media-bin) {
      max-height: 280px;
      border-right: none;
      border-bottom: 1px solid #263042;
    }
    .upper-row > :global(.viewer-panel) {
      min-height: 300px;
    }
    .upper-row > :global(.inspector) {
      max-height: 340px;
      border-left: none;
      border-top: 1px solid #263042;
    }
    .workspace-grid > :global(.timeline-shell) {
      min-height: 320px;
    }
    .workspace-grid > :global(.timeline-shell .tl-viewport) {
      min-height: 240px;
    }
  }
  .proxy-generating-dot { color: var(--mc-tungsten-amber, #f2a33c); font-size: 9px; margin-left: 4px; }
  .proxy-settings-trigger { position: relative; gap: 2px; }
  .proxy-settings-trigger.proxy { color: var(--mc-ok, #57c98a); border-color: rgba(87, 201, 138, 0.45); }
  .proxy-settings-trigger.generating { color: var(--mc-tungsten-amber, #f2a33c); border-color: rgba(242, 163, 60, 0.45); }
  .proxy-settings-trigger.none { color: var(--mc-text-dim, #6f7a87); }
  .proxy-trigger-progress { font-size: 8px; font-weight: 700; line-height: 1; }
  .project-rev-pill { display: none; }
</style>
