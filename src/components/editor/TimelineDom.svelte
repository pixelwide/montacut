<script lang="ts">
  import { onDestroy } from 'svelte';
  import { buildPreviewPngUrl, fetchWaveformLod } from '../../lib/editor/api';
  import {
    computeZoomAnchorScroll,
    formatTimecode,
    fpsToFloat,
    frameToX,
    isTimelineClick,
    makeRationalTime,
    filterRazorSnapTargets,
    makeTimeRange,
    clampGroupMoveDelta,
    reconcileClipSelection,
    resolveEdgeDragRange,
    resolveRazorSplitFrame,
    resolveRollDragRange,
    selectWaveformLod,
    sliceAudioWaveformBins,
    snapFrame,
    snapFrameMagnetic,
    xToFrame,
  } from '../../lib/editor/timelineMath';
  import { formatBindingBadge } from '../../lib/editor/keymap';
  import { detectHostOs, type HostOs } from '../../lib/editor/hostPlatform';
  import type { ActionId, KeyBinding } from '../../lib/editor/keymapPresets';
  import { buildTimelineCandidateOverlayModel } from '../../lib/editor/u10Review';
  import {
    nudgeRange,
    resolveRangeDrag,
    type RangeFrames,
  } from '../../lib/editor/rangeSelection';
  import EditorIcon from './EditorIcon.svelte';
  import { colorHex } from '../../lib/editor/timelineMarkers.js';
  import { buildClipDisplayNames, buildTrackDisplayNames } from '../../lib/editor/mediaPreview';
  import type { Language } from '../../lib/i18n';

  function trackTone(kind: string): 'video' | 'master' | 'guide' | 'subtitle' | 'other' {
    if (kind === 'video_primary' || kind === 'video_overlay') return 'video';
    if (kind === 'audio_master') return 'master';
    if (kind === 'audio_vocal_guide' || kind === 'audio_mr_guide') return 'guide';
    if (kind === 'subtitle') return 'subtitle';
    return 'other';
  }
  import {
    computeMarqueeSelection,
    normalizeMarqueeRect,
  } from '../../modules/timeline-marquee-select.mjs';
  import { filmstripFrames, planClipStrip, resamplePeaks } from '../../lib/editor/clipStrip';
  import {
    getClipFadeState,
    resolveFadeHandleDrag,
    upsertClipFadeLayers,
  } from '../../modules/clip-fade-handles.mjs';
  import {
    moveTimelineClipSelection,
    resolveTimelineClipId,
    type TimelineNavMove,
  } from '../../lib/editor/timelineKeyboardNav';
  import type {
    ImpactPlan,
    JsonClip,
    JsonFps,
    JsonProject,
    JsonTrack,
    ReviewDiffResponse,
    ReviewStateDto,
    SnapTarget,
    ToolMode,
  } from '../../lib/editor/types';

  interface Props {
    language?: Language;
    project: JsonProject;
    weddingSlots?: Array<{
      slotId: string;
      state: string;
      stateLabel?: string;
      hatch: boolean;
      approved: boolean;
      startFrame: number;
      endFrame: number;
    }>;
    playheadFrame: number;
    inFrame: number | null;
    outFrame: number | null;
    selectedClipIds: string[];
    selectedTrackId: string | null;
    snapEnabled: boolean;
    overlapMode?: boolean;
    snapToleranceFrames: number;
    toolMode: ToolMode;
    pxPerSec: number;
    scrollPx: number;
    focusRef: HTMLDivElement | null;
    reviewState?: ReviewStateDto | null;
    previewBranchId?: string | null;
    selectedReviewBundleIds?: string[];
    reviewDiffResult?: ReviewDiffResponse | null;
    visualizerEnergy?: number[];
    visualizerFramesPerSec?: number;
    visualizerBeatTimes?: number[];
    titlePlates?: Array<Record<string, any>>;
    titleLayerEnabled?: boolean;
    titleActiveId?: string | null;
    onSelectTitlePlate?: (id: string) => void;
    userMarkers?: Array<{
      id: string;
      kind: 'point' | 'range';
      startFrame: number;
      endFrame: number;
      name: string;
      color: string;
    }>;
    onSeek: (frame: number) => void;
    onHoverScrub?: (frame: number | null) => void;
    onSelectClips: (ids: string[]) => void;
    onSelectTrack: (trackId: string) => void;
    onSelectSubtitle: (subId: string) => void;
    onSelectBeat: (beatId: string) => void;
    onZoomScrollChange: (pxPerSec: number, scrollPx: number) => void;
    onPointerIntent: (intent: unknown) => unknown | Promise<unknown>;
    onCommand: (cmd: unknown) => void;
    onPreviewImpact: (cmd: unknown) => Promise<ImpactPlan>;
    onDragDraftUpdate: (clipId: string | null, targetFrame: number | null) => void;
    onToolModeChange: (mode: ToolMode) => void;
    onToggleSnap: () => void;
    onToggleOverlapMode?: () => void;
    onSoundAlign?: (clipIds: string[]) => void;
    onReplaceSelected?: (clipIds?: string[]) => void;
    onDuplicateSelected?: (clipIds?: string[]) => void;
    onDetachAudio?: (clipIds?: string[]) => void;
    onReattachAudio?: (clipIds?: string[]) => void;
    rangeSelection?: RangeFrames | null;
    onRangeChange?: (range: RangeFrames | null) => void;
    onEffectiveRangeChange?: (range: RangeFrames | null) => void;
    keymap?: Partial<Record<ActionId, KeyBinding | null>>;
    hostOs?: HostOs;
    onSplitAtPlayhead?: () => void;
    onDeleteRipple?: () => void;
  }

  let {
    language = 'ko',
    project,
    weddingSlots = [],
    playheadFrame,
    inFrame,
    outFrame,
    selectedClipIds,
    selectedTrackId,
    snapEnabled,
    overlapMode = false,
    snapToleranceFrames,
    toolMode,
    pxPerSec,
    scrollPx,
    focusRef = $bindable<HTMLDivElement | null>(null),
    reviewState = null,
    previewBranchId = null,
    selectedReviewBundleIds = [],
    reviewDiffResult = null,
    visualizerEnergy = [],
    visualizerFramesPerSec = 30,
    visualizerBeatTimes = [],
    titlePlates = [],
    titleLayerEnabled = false,
    titleActiveId = null,
    onSelectTitlePlate = undefined,
    userMarkers = [],
    onSeek,
    onHoverScrub = () => {},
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
    onToggleOverlapMode,
    onSoundAlign,
    onReplaceSelected,
    onDuplicateSelected,
    onDetachAudio,
    onReattachAudio,
    rangeSelection = null,
    onRangeChange = () => {},
    onEffectiveRangeChange = () => {},
    keymap = {},
    hostOs: hostOsProp,
    onSplitAtPlayhead,
    onDeleteRipple,
  }: Props = $props();

  const tr = (ko: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : ko);

  function trackKindLabel(kind: string): string {
    const map: Record<string, string> = {
      audio_master: tr('오디오', 'Audio', 'オーディオ'),
      video_primary: tr('비디오', 'Video', 'ビデオ'),
      audio_vocal_guide: tr('보컬 가이드', 'Vocal guide', 'ボーカルガイド'),
      audio_mr_guide: tr('MR 가이드', 'MR guide', 'MRガイド'),
      subtitle: tr('자막', 'Subtitles', '字幕'),
    };
    return map[kind] ?? kind;
  }
  function trackDisplayLabel(track: JsonTrack): string {
    switch (track.kind) {
      case 'video_primary':
        return tr('비디오', 'Video', 'ビデオ');
      case 'video_overlay':
        return tr('오버레이', 'Overlay', 'オーバーレイ');
      case 'audio_master':
        return tr('마스터 오디오', 'Master audio', 'マスターオーディオ');
      case 'audio_vocal_guide':
        return tr('보컬 가이드', 'Vocal guide', 'ボーカルガイド');
      case 'audio_mr_guide':
        return tr('MR 가이드', 'MR guide', 'MRガイド');
      case 'audio_sfx':
        return tr('효과음', 'Sound effects', '効果音');
      case 'audio_dialogue':
        return tr('대사', 'Dialogue', 'セリフ');
      case 'audio_bgm':
        return tr('배경음', 'Background music', 'BGM');
      case 'subtitle':
        return tr('자막', 'Subtitles', '字幕');
      default:
        return trackKindLabel(track.kind);
    }
  }

  const hostOs = $derived(hostOsProp ?? detectHostOs());

  function keyHint(actionId: ActionId, fallback = ''): string {
    const badge = formatBindingBadge(keymap[actionId], hostOs);
    return badge === '미할당' ? fallback : badge;
  }

  function snapTargetLabel(targetId: string | null): string {
    if (!targetId) return '';
    if (targetId === 'playhead') return tr('재생헤드', 'Playhead', 'プレイヘッド');
    if (targetId.startsWith('beat:')) return tr('비트', 'Beat', 'ビート');
    if (targetId.startsWith('anchor:')) return tr('보컬 앵커', 'Vocal anchor', 'ボーカルアンカー');
    if (targetId.startsWith('rev:')) return tr('반전점', 'Reversal point', '反転点');
    if (targetId.endsWith(':start') || targetId.endsWith(':end')) return tr('편집점', 'Edit point', '編集点');
    return tr('요소', 'Element', '要素');
  }

  let viewportWidthPx = $state(960);
  let scrubbing = $state(false);
  let razorHoverFrame = $state<number | null>(null);
  let waveformPeaks = $state<Record<string, Array<[number, number]>>>({});
  let clipHeightPx = $state(56);
  const seqAspect = $derived(
    project.timeline.sequence.height > 0
      ? project.timeline.sequence.width / project.timeline.sequence.height
      : 16 / 9,
  );
  function stripPlan(clipWidthPx: number) {
    return planClipStrip({ clipWidthPx, clipHeightPx, pxPerSec, aspectRatio: seqAspect });
  }
  let filmstripThumbStates = $state<Record<string, 'loading' | 'loaded'>>({});
  const filmstripRetryTimers = new Map<HTMLImageElement, ReturnType<typeof setTimeout>>();
  function clipMediaRevision(clip: JsonClip): string {
    const asset = project.assets.find((item) => item.asset_id === clip.asset_id);
    return [project.project_id, project.current_rev, clip.clip_id, clip.asset_id, asset?.rel_path ?? '', asset?.content_sha256 ?? '']
      .join(':');
  }
  function thumbUrl(frame: number, clip: JsonClip): string {
    return buildPreviewPngUrl({
      timelineFrame: frame,
      showSafeArea: false,
      showTimecode: false,
      showSubtitles: false,
      branch: '',
      maxWidth: 320,
      maxHeight: 180,
      revision: clipMediaRevision(clip),
    });
  }
  function filmstripThumbKey(clip: JsonClip, frame: number, idx: number): string {
    return `${clipMediaRevision(clip)}:${frame}:${idx}`;
  }
  function trackThumb(img: HTMLImageElement, key: string) {
    return {
      destroy() {
        const timer = filmstripRetryTimers.get(img);
        if (timer !== undefined) clearTimeout(timer);
        filmstripRetryTimers.delete(img);
        delete filmstripThumbStates[key];
      },
    };
  }
  function loadFilmstripThumb(ev: Event, key: string) {
    const img = ev.currentTarget as HTMLImageElement | null;
    if (!img) return;
    filmstripThumbStates = { ...filmstripThumbStates, [key]: 'loaded' };
    const timer = filmstripRetryTimers.get(img);
    if (timer) clearTimeout(timer);
    filmstripRetryTimers.delete(img);
  }
  function retryFilmstripThumb(ev: Event, frame: number, clip: JsonClip, idx: number, key: string) {
    const img = ev.currentTarget as HTMLImageElement | null;
    if (!img) return;
    filmstripThumbStates = { ...filmstripThumbStates, [key]: 'loading' };
    const attempt = Number(img.dataset.retry ?? '0');
    if (attempt >= 3 || filmstripRetryTimers.has(img)) return;
    const delays = [250, 750, 1500];
    const nextAttempt = attempt + 1;
    img.dataset.retry = String(nextAttempt);
    const timer = setTimeout(() => {
      filmstripRetryTimers.delete(img);
      if (img.isConnected && filmstripThumbKey(clip, frame, idx) === key) img.src = `${thumbUrl(frame, clip)}&retry=${nextAttempt}`;
    }, delays[attempt]);
    filmstripRetryTimers.set(img, timer);
  }
  onDestroy(() => {
    for (const timer of filmstripRetryTimers.values()) clearTimeout(timer);
    filmstripRetryTimers.clear();
  });
  function weddingSlotForClip(clip: JsonClip, track: JsonTrack) {
    if (track.kind !== 'video_primary' || weddingSlots.length === 0) return null;
    const tokenMatch = weddingSlots.find((slot) => {
      const escaped = slot.slotId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('(^|[_-])' + escaped + '($|[_-])').test(clip.clip_id);
    });
    if (tokenMatch) return tokenMatch;
    const clipStart = clip.tl_range.start.num;
    const clipDuration = clip.tl_range.end.num - clipStart;
    return weddingSlots.find((slot) =>
      slot.startFrame === clipStart && slot.endFrame - slot.startFrame === clipDuration
    ) ?? null;
  }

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
    | {
        mode: 'move';
        clipId: string;
        clipIds: string[];
        rawFrame: number;
        snappedFrame: number;
        snapTargetId: string | null;
        startX: number;
        origFrame: number;
        moved: boolean;
        originTrackId: string;
        targetTrackId: string;
        trackShiftPx: number;
        trackBounds: Array<{ id: string; kind: string; top: number; bottom: number }>;
      }
    | null
  >(null);
  let fadeDrag = $state<{
    clipId: string;
    side: 'in' | 'out';
    startX: number;
    clipWidthPx: number;
    initialIn: number;
    initialOut: number;
    currentIn: number;
    currentOut: number;
    moved: boolean;
  } | null>(null);
  let moveRejectNote = $state('');
  let suppressClipClick = false;
  let clipContextMenu = $state<{ x: number; y: number; clipIds: string[] } | null>(null);
  let rangeDrag = $state<{
    anchorFrame: number;
    currentFrame: number;
    moved: boolean;
    startX: number;
    fromRuler: boolean;
  } | null>(null);
  let marqueeDrag = $state<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    moved: boolean;
    additive: boolean;
    subtractive: boolean;
  } | null>(null);

  $effect(() => {
    if (toolMode !== 'razor' && razorHoverFrame !== null) {
      razorHoverFrame = null;
      onHoverScrub(null);
    }
  });

  const fps: JsonFps = $derived(project.timeline.sequence.fps);
  const fpsVal = $derived(fpsToFloat(fps));
  const totalFrames = $derived(Math.max(1, project.timeline.sequence.target_duration.num));
  const effectiveRange = $derived.by((): RangeFrames | null => {
    if (rangeDrag) {
      return resolveRangeDrag({
        anchorFrame: rangeDrag.anchorFrame,
        currentFrame: rangeDrag.currentFrame,
        totalFrames,
      });
    }
    return rangeSelection;
  });
  $effect(() => {
    onEffectiveRangeChange(effectiveRange);
  });
  const currentLod = $derived(selectWaveformLod(pxPerSec));
  const sortedTracks = $derived(
    [...project.timeline.tracks].sort((a, b) => a.order - b.order)
  );
  const clipDisplayNames = $derived(
    buildClipDisplayNames(project.timeline.clips, project.assets)
  );
  const trackDisplayNames = $derived(buildTrackDisplayNames(project.timeline.tracks));
  function clipDisplayLabel(clip: JsonClip): string {
    const raw = clipDisplayNames.get(clip.clip_id) ?? tr('클립', 'Clip', 'クリップ');
    // Translate only generated fallback labels (클립 N / 미디어 N, optional
    // uniqueness suffix); asset filenames are user data and pass through.
    const match = /^(클립|미디어) (\d+)(\s\(\d+\))?$/.exec(raw);
    if (!match) return raw;
    const suffix = match[3] ?? '';
    return match[1] === '클립'
      ? tr(raw, `Clip ${match[2]}${suffix}`, `クリップ ${match[2]}${suffix}`)
      : tr(raw, `Media ${match[2]}${suffix}`, `メディア ${match[2]}${suffix}`);
  }
  function trackLabelFor(track: JsonTrack): string {
    const raw = trackDisplayNames.get(track.track_id);
    if (!raw) return trackDisplayLabel(track);
    // buildTrackDisplayNames emits Korean kind labels with an optional
    // uniqueness suffix; translate that generated label at display time only.
    const match = /^(.*?)(\s\(\d+\))?$/.exec(raw);
    const base = match?.[1] ?? raw;
    const suffix = match?.[2] ?? '';
    const translated: Record<string, string> = {
      '오디오': tr('오디오', 'Audio', 'オーディオ'),
      '비디오': tr('비디오', 'Video', 'ビデオ'),
      '오버레이': tr('오버레이', 'Overlay', 'オーバーレイ'),
      '마스터 오디오': tr('마스터 오디오', 'Master audio', 'マスターオーディオ'),
      '보컬 가이드': tr('보컬 가이드', 'Vocal guide', 'ボーカルガイド'),
      'MR 가이드': tr('MR 가이드', 'MR guide', 'MRガイド'),
      '효과음': tr('효과음', 'Sound effects', '効果音'),
      '대사': tr('대사', 'Dialogue', 'セリフ'),
      '배경음': tr('배경음', 'Background music', 'BGM'),
      '자막': tr('자막', 'Subtitles', '字幕'),
      '트랙': tr('트랙', 'Track', 'トラック'),
    };
    const label = translated[base];
    return label ? `${label}${suffix}` : raw;
  }
  // Song-section labels are stored project data; translate only known
  // generated defaults at display time and never rewrite the stored value.
  const SECTION_LABEL_TRANSLATIONS: Record<string, [string, string]> = {
    '인트로': ['Intro', 'イントロ'],
    '전주': ['Intro', '前奏'],
    '도입': ['Intro', '導入'],
    '벌스': ['Verse', 'ヴァース'],
    '절': ['Verse', 'ヴァース'],
    '프리코러스': ['Pre-chorus', 'プリコーラス'],
    '프리 코러스': ['Pre-chorus', 'プリコーラス'],
    '코러스': ['Chorus', 'コーラス'],
    '후렴': ['Chorus', 'サビ'],
    '하이라이트': ['Highlight', 'ハイライト'],
    '브리지': ['Bridge', 'ブリッジ'],
    '간주': ['Interlude', '間奏'],
    '드롭': ['Drop', 'ドロップ'],
    '빌드업': ['Build-up', 'ビルドアップ'],
    '훅': ['Hook', 'フック'],
    '랩': ['Rap', 'ラップ'],
    '댄스 브레이크': ['Dance break', 'ダンスブレイク'],
    '브레이크': ['Break', 'ブレイク'],
    '아웃트로': ['Outro', 'アウトロ'],
    '후주': ['Outro', '後奏'],
    '엔딩': ['Ending', 'エンディング'],
    '파트': ['Part', 'パート'],
  };
  function sectionLabelDisplay(label: string): string {
    const trimmed = label.trim();
    const verse = /^(\d+)절$/.exec(trimmed);
    if (verse) return tr(label, `Verse ${verse[1]}`, `${verse[1]}番`);
    const part = /^([A-Za-z])파트$/.exec(trimmed);
    if (part) return tr(label, `Part ${part[1]}`, `${part[1]}パート`);
    const exact = SECTION_LABEL_TRANSLATIONS[trimmed];
    if (exact) return tr(label, exact[0], exact[1]);
    const numbered = /^(.*?)\s*(\d+)$/.exec(trimmed);
    const base = numbered ? SECTION_LABEL_TRANSLATIONS[numbered[1]] : undefined;
    if (numbered && base) return tr(label, `${base[0]} ${numbered[2]}`, `${base[1]} ${numbered[2]}`);
    return label;
  }
  function weddingStateDisplay(slot: { state: string; stateLabel?: string }): string {
    switch (slot.state) {
      case 'unborn':
        return tr(slot.stateLabel ?? '미생성', 'Not generated', '未生成');
      case 'generating':
        return tr(slot.stateLabel ?? '생성중', 'Generating', '生成中');
      case 'review_pending':
        return tr(slot.stateLabel ?? '검수대기', 'Awaiting review', 'レビュー待ち');
      case 'approved':
        return tr(slot.stateLabel ?? '통과', 'Passed', '通過');
      case 'regenerating':
        return tr(slot.stateLabel ?? '재생성', 'Regenerating', '再生成');
      case 'fallback':
        return tr(slot.stateLabel ?? '폴백', 'Fallback', 'フォールバック');
      default:
        return slot.stateLabel ?? slot.state;
    }
  }
  const anySoloTrack = $derived(project.timeline.tracks.some((t) => t.solo));
  const magneticPreviewTrackLabel = $derived.by(() => {
    const preview = magneticPreview;
    if (!preview) return '';
    const track = sortedTracks.find((t) => t.track_id === preview.trackId);
    return track ? trackDisplayLabel(track) : tr('선택 트랙', 'Selected track', '選択トラック');
  });
  const overlayModel = $derived(
    buildTimelineCandidateOverlayModel({
      project,
      reviewState,
      previewBranchId,
      selectedBundleIds: selectedReviewBundleIds,
      diffResult: reviewDiffResult,
    })
  );

  // Visible viewport window + 1-screen buffer for 500-cut DOM virtualization (U07-SC03)
  const visibleWindow = $derived.by(() => {
    const startF = Math.max(0, xToFrame(-viewportWidthPx, pxPerSec, fps, scrollPx));
    const endF = Math.min(totalFrames, xToFrame(viewportWidthPx * 2, pxPerSec, fps, scrollPx));
    return { startF, endF };
  });

  const beatStrongCount = $derived(
    project.timeline.markers.beats.filter((b) => b.is_downbeat === true).length
  );
  const beatWeakCount = $derived(
    project.timeline.markers.beats.filter((b) => b.is_downbeat === false).length
  );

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

  const assetsById = $derived(new Map(project.assets.map((a) => [a.asset_id, a])));
  function clipAsset(clip: JsonClip) {
    return assetsById.get(clip.asset_id) ?? null;
  }
  function isAudioKindTrack(kind: string): boolean {
    return kind.startsWith('audio_');
  }
  function isDetachedAudioClip(clip: JsonClip): boolean {
    if (!clip.audio_link.linked_audio_clip_id) return false;
    const track = sortedTracks.find((t) => t.track_id === clip.track_id);
    return Boolean(track && isAudioKindTrack(track.kind));
  }
  function canDetachClipAudio(clip: JsonClip): boolean {
    const track = sortedTracks.find((t) => t.track_id === clip.track_id);
    const asset = clipAsset(clip);
    return Boolean(
      track &&
        (track.kind === 'video_primary' || track.kind === 'video_overlay') &&
        asset?.media_kind === 'video' &&
        asset.embedded_audio_present &&
        !clip.audio_link.linked_audio_clip_id
    );
  }
  function canReattachClipAudio(clip: JsonClip): boolean {
    const link = clip.audio_link.linked_audio_clip_id;
    if (!link) return false;
    return project.timeline.clips.some((c) => c.clip_id === link);
  }
  function detachAudioTargets(ids: string[]): string[] {
    return ids.filter((id) => {
      const clip = project.timeline.clips.find((c) => c.clip_id === id);
      return Boolean(clip && canDetachClipAudio(clip));
    });
  }
  function reattachAudioTargets(ids: string[]): string[] {
    return ids.filter((id) => {
      const clip = project.timeline.clips.find((c) => c.clip_id === id);
      return Boolean(clip && canReattachClipAudio(clip));
    });
  }
  function clipIsVisual(clip: JsonClip): boolean {
    if (isDetachedAudioClip(clip)) return false;
    const kind = clipAsset(clip)?.media_kind;
    return kind === 'video' || kind === 'image';
  }
  function clipHasAudio(clip: JsonClip): boolean {
    const asset = clipAsset(clip);
    if (!asset) return false;
    return asset.media_kind === 'audio' || (asset.media_kind === 'video' && asset.embedded_audio_present);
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
      if (track.kind === 'subtitle') continue;
      for (const clip of visibleClipsForTrack(track.track_id)) {
        if (!clipHasAudio(clip)) continue;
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

  function fadeKindsForClip(clip: JsonClip): Array<'audio' | 'video'> {
    const kinds: Array<'audio' | 'video'> = [];
    if (clipHasAudio(clip)) kinds.push('audio');
    if (clipIsVisual(clip)) kinds.push('video');
    if (kinds.length === 0) kinds.push('audio');
    return kinds;
  }

  function fadeDisplayState(clip: JsonClip) {
    const base = getClipFadeState(clip);
    if (fadeDrag && fadeDrag.clipId === clip.clip_id) {
      return { ...base, fadeInSeconds: fadeDrag.currentIn, fadeOutSeconds: fadeDrag.currentOut };
    }
    return base;
  }

  function startFadeDrag(ev: PointerEvent, clip: JsonClip, side: 'in' | 'out') {
    if (ev.button !== 0 || toolMode === 'razor') return;
    ev.preventDefault();
    ev.stopPropagation();
    suppressClipClick = false;
    onSelectTrack(clip.track_id);
    onSelectClips([clip.clip_id]);
    const host = (ev.currentTarget as HTMLElement | null)?.closest('.clip-box') as HTMLElement | null;
    const width = Math.max(8, host?.getBoundingClientRect().width ?? 1);
    const state = getClipFadeState(clip);
    fadeDrag = {
      clipId: clip.clip_id,
      side,
      startX: ev.clientX,
      clipWidthPx: width,
      initialIn: state.fadeInSeconds,
      initialOut: state.fadeOutSeconds,
      currentIn: state.fadeInSeconds,
      currentOut: state.fadeOutSeconds,
      moved: false,
    };
  }

  function resolveFadeDragAt(clientX: number, drag: NonNullable<typeof fadeDrag>) {
    const clip = project.timeline.clips.find((c) => c.clip_id === drag.clipId);
    if (!clip) return null;
    const deltaPx = drag.side === 'in' ? clientX - drag.startX : drag.startX - clientX;
    return resolveFadeHandleDrag({
      clip,
      side: drag.side,
      initialInSeconds: drag.initialIn,
      initialOutSeconds: drag.initialOut,
      deltaPx,
      clipWidthPx: drag.clipWidthPx,
      fps: fpsVal,
    });
  }

  function updateFadeDrag(ev: PointerEvent) {
    if (!fadeDrag) return;
    const next = resolveFadeDragAt(ev.clientX, fadeDrag);
    if (!next) return;
    fadeDrag = {
      ...fadeDrag,
      currentIn: next.fadeInSeconds,
      currentOut: next.fadeOutSeconds,
      moved: fadeDrag.moved || Math.abs(ev.clientX - fadeDrag.startX) >= 2,
    };
  }

  function finishFadeDrag(ev?: PointerEvent) {
    if (!fadeDrag) return false;
    const finished = fadeDrag;
    const next = ev ? resolveFadeDragAt(ev.clientX, finished) : null;
    const finalIn = next ? next.fadeInSeconds : finished.currentIn;
    const finalOut = next ? next.fadeOutSeconds : finished.currentOut;
    fadeDrag = null;
    const clip = project.timeline.clips.find((c) => c.clip_id === finished.clipId);
    if (!clip) return true;
    if (finalIn !== finished.initialIn || finalOut !== finished.initialOut) {
      const effects = upsertClipFadeLayers(
        clip,
        { fadeInSeconds: finalIn, fadeOutSeconds: finalOut },
        { kinds: fadeKindsForClip(clip) },
      );
      onCommand({ SetClipEffects: { clip_id: clip.clip_id, effects } });
    }
    return true;
  }

  export function cancelActiveDrag(): boolean {
    if (fadeDrag) {
      fadeDrag = null;
      return true;
    }
    if (marqueeDrag) {
      marqueeDrag = null;
      return true;
    }
    if (!dragState) return false;
    dragState = null;
    onDragDraftUpdate(null, null);
    return true;
  }

  function laneFrameFromClientX(clientX: number): number {
    if (!focusRef) return 0;
    const rect = focusRef.getBoundingClientRect();
    const relX = clientX - rect.left - 190;
    return Math.max(0, Math.min(totalFrames, xToFrame(relX, pxPerSec, fps, scrollPx)));
  }

  function handleTimelinePointerMove(ev: PointerEvent) {
    if (toolMode !== 'razor' || dragState || rangeDrag) return;
    const target = ev.target as HTMLElement | null;
    if (!target?.closest('.clip-box')) {
      if (razorHoverFrame !== null) {
        razorHoverFrame = null;
        onHoverScrub(null);
      }
      return;
    }
    const frame = laneFrameFromClientX(ev.clientX);
    if (frame !== razorHoverFrame) {
      razorHoverFrame = frame;
      onHoverScrub(frame);
    }
  }

  function handleTimelinePointerLeave() {
    if (razorHoverFrame !== null) {
      razorHoverFrame = null;
      onHoverScrub(null);
    }
  }

  function collectClipBoundsForMarquee() {
    if (!focusRef) return [];
    const viewportRect = focusRef.getBoundingClientRect();
    const rows = new Map<string, HTMLElement>();
    for (const el of Array.from(focusRef.querySelectorAll<HTMLElement>('.tl-row[data-track-id]'))) {
      rows.set(el.dataset.trackId ?? '', el);
    }
    const bounds: Array<{
      id: string;
      trackId: string;
      enabled: boolean;
      bounds: { left: number; top: number; right: number; bottom: number };
    }> = [];
    for (const clip of project.timeline.clips) {
      const row = rows.get(clip.track_id);
      const lane = row?.querySelector<HTMLElement>('.track-lane');
      if (!row || !lane) continue;
      const rowRect = row.getBoundingClientRect();
      const laneRect = lane.getBoundingClientRect();
      const left = laneRect.left - viewportRect.left + frameToX(clip.tl_range.start.num, pxPerSec, fps, scrollPx);
      const right = laneRect.left - viewportRect.left + frameToX(clip.tl_range.end.num, pxPerSec, fps, scrollPx);
      bounds.push({
        id: clip.clip_id,
        trackId: clip.track_id,
        enabled: clip.enabled !== false,
        bounds: {
          left,
          top: rowRect.top - viewportRect.top + 4,
          right,
          bottom: rowRect.bottom - viewportRect.top - 4,
        },
      });
    }
    return bounds;
  }

  function startMarqueeDrag(ev: PointerEvent, trackId: string | null) {
    if (ev.button !== 0 || toolMode === 'razor' || !focusRef) return;
    const target = ev.target as HTMLElement | null;
    if (target?.closest('.clip-box, .edge-handle, .roll-handle, .range-rail, button, input, select, .tl-overlay-lock')) {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    suppressClipClick = false;
    const rect = focusRef.getBoundingClientRect();
    const localX = ev.clientX - rect.left;
    const localY = ev.clientY - rect.top;
    marqueeDrag = {
      startX: localX,
      startY: localY,
      currentX: localX,
      currentY: localY,
      moved: false,
      additive: ev.shiftKey || ev.metaKey || ev.ctrlKey,
      subtractive: ev.altKey,
    };
    if (trackId) onSelectTrack(trackId);
    focusRef.focus();
  }

  function finishMarqueeDrag(ev?: PointerEvent) {
    if (!marqueeDrag) return;
    const finished = marqueeDrag;
    marqueeDrag = null;
    const moved =
      finished.moved ||
      Math.hypot(finished.currentX - finished.startX, finished.currentY - finished.startY) >= 4;
    if (!moved) {
      onSelectClips([]);
      const clientX =
        ev?.clientX ??
        (focusRef ? focusRef.getBoundingClientRect().left + finished.startX : 0);
      onSeek(laneFrameFromClientX(clientX));
      return;
    }
    const result = computeMarqueeSelection({
      clips: collectClipBoundsForMarquee(),
      drag: {
        startX: finished.startX,
        startY: finished.startY,
        currentX: finished.currentX,
        currentY: finished.currentY,
      },
      existingIds: selectedClipIds,
      modifiers: { shiftKey: finished.additive, altKey: finished.subtractive },
      minDragDistancePx: 4,
      includeDisabled: true,
    });
    onSelectClips(result.selectedIds);
  }

  function startRangeDrag(ev: PointerEvent, trackId: string | null, fromRuler = false) {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (
      !fromRuler &&
      !target?.classList.contains('range-rail') &&
      target?.closest('.clip-box, .edge-handle, .roll-handle, button, input, select, .tl-overlay-lock')
    ) {
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    suppressClipClick = false;
    const raw = laneFrameFromClientX(ev.clientX);
    const snap = snapFrame(raw, snapTargets, snapToleranceFrames, snapEnabled);
    rangeDrag = {
      anchorFrame: snap.frame,
      currentFrame: snap.frame,
      moved: false,
      startX: ev.clientX,
      fromRuler,
    };
    if (trackId) onSelectTrack(trackId);
    focusRef?.focus();
  }

  function startEdgeDrag(ev: PointerEvent, clip: JsonClip, edge: 'Start' | 'End') {
    ev.stopPropagation();
    suppressClipClick = false;
    onSelectTrack(clip.track_id);
    onSelectClips([clip.clip_id]);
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
    suppressClipClick = false;
    onSelectTrack(leftClip.track_id);
    onSelectClips([leftClip.clip_id, rightClip.clip_id]);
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

  function startMoveDrag(ev: PointerEvent, clip: JsonClip) {
    ev.stopPropagation();
    suppressClipClick = false;
    if (ev.shiftKey && toolMode !== 'razor') {
      startRangeDrag(ev, clip.track_id);
      return;
    }
    if (toolMode === 'razor') return; // razor click handles splitting
    if (clipLockStrength(clip) === 'HARD_LOCK') {
      moveRejectNote = tr(`잠긴 클립은 이동할 수 없습니다: ${clipDisplayLabel(clip)}`, `Locked clips cannot be moved: ${clipDisplayLabel(clip)}`, `ロックされたクリップは移動できません: ${clipDisplayLabel(clip)}`);
      return;
    }
    moveRejectNote = '';
    const existingIds = new Set(project.timeline.clips.map((c) => c.clip_id));
    const keepMulti = selectedClipIds.includes(clip.clip_id);
    const clipIds = keepMulti
      ? selectedClipIds.filter((id) => existingIds.has(id))
      : [clip.clip_id];
    if (clipIds.length === 0) clipIds.push(clip.clip_id);
    const trackBounds =
      typeof document !== 'undefined'
        ? Array.from(document.querySelectorAll<HTMLElement>('.tl-row[data-track-id]'))
            .map((el) => {
              const rect = el.getBoundingClientRect();
              return {
                id: el.dataset.trackId ?? '',
                kind: el.dataset.trackKind ?? '',
                top: rect.top,
                bottom: rect.bottom,
              };
            })
            .filter((b) => b.id && b.kind !== 'subtitle' && b.kind !== 'title')
        : [];
    dragState = {
      mode: 'move',
      clipId: clip.clip_id,
      clipIds,
      rawFrame: clip.tl_range.start.num,
      snappedFrame: clip.tl_range.start.num,
      snapTargetId: null,
      startX: ev.clientX,
      origFrame: clip.tl_range.start.num,
      moved: false,
      originTrackId: clip.track_id,
      targetTrackId: clip.track_id,
      trackShiftPx: 0,
      trackBounds,
    };
    onSelectTrack(clip.track_id);
    if (!keepMulti) onSelectClips([clip.clip_id]);
    onDragDraftUpdate(clip.clip_id, clip.tl_range.start.num);
  }

  function handleWindowPointerMove(ev: PointerEvent) {
    if (fadeDrag) {
      updateFadeDrag(ev);
      return;
    }
    if (scrubbing && focusRef) {
      const rect = focusRef.getBoundingClientRect();
      const relX = ev.clientX - rect.left - 190;
      const frame = Math.max(0, Math.min(totalFrames, xToFrame(relX, pxPerSec, fps, scrollPx)));
      onSeek(frame);
    }
    if (marqueeDrag) {
      if (!focusRef) return;
      const rect = focusRef.getBoundingClientRect();
      const localX = ev.clientX - rect.left;
      const localY = ev.clientY - rect.top;
      marqueeDrag = {
        ...marqueeDrag,
        currentX: localX,
        currentY: localY,
        moved:
          marqueeDrag.moved ||
          Math.hypot(localX - marqueeDrag.startX, localY - marqueeDrag.startY) >= 4,
      };
      return;
    }
    if (rangeDrag) {
      const raw = laneFrameFromClientX(ev.clientX);
      const snap = snapFrame(raw, snapTargets, snapToleranceFrames, snapEnabled);
      rangeDrag = {
        ...rangeDrag,
        currentFrame: snap.frame,
        // Allow small pointer jitter on a click so bottom/track clicks still seek;
        // a real range drag must travel more than 5px horizontally.
        moved: rangeDrag.moved || !isTimelineClick(rangeDrag.startX, ev.clientX, 5),
      };
      return;
    }
    if (!dragState) return;
    const dx = ev.clientX - dragState.startX;
    if (!isTimelineClick(dragState.startX, ev.clientX)) suppressClipClick = true;
    const dFrames = Math.round((dx / Math.max(1, pxPerSec)) * fpsVal);
    const moveDelta =
      dragState.mode === 'move' && dragState.clipIds.length > 1
        ? clampGroupMoveDelta(project.timeline.clips, dragState.clipIds, dFrames)
        : dFrames;
    const raw = Math.max(0, Math.min(totalFrames, dragState.origFrame + moveDelta));
    const moveClipId = dragState.mode === 'move' ? dragState.clipId : null;
    let targetTrackId = dragState.mode === 'move' ? dragState.targetTrackId : '';
    let trackShiftPx = dragState.mode === 'move' ? dragState.trackShiftPx : 0;
    if (dragState.mode === 'move' && dragState.trackBounds.length > 0) {
      const moveDrag = dragState;
      const hit = moveDrag.trackBounds.find(
        (b) => ev.clientY >= b.top && ev.clientY <= b.bottom
      );
      let target = hit ?? null;
      if (!target) {
        let bestDist = Infinity;
        for (const b of moveDrag.trackBounds) {
          const dist = Math.abs(ev.clientY - (b.top + b.bottom) / 2);
          if (dist < bestDist) {
            bestDist = dist;
            target = b;
          }
        }
      }
      if (target) {
        targetTrackId = target.id;
        const origin = moveDrag.trackBounds.find((b) => b.id === moveDrag.originTrackId);
        trackShiftPx = origin ? target.top - origin.top : 0;
      }
    }
    const snap =
      dragState.mode === 'move'
        ? snapFrameMagnetic(
            raw,
            snapTargets.filter(
              (t) => t.target_id !== `${moveClipId}:start` && t.target_id !== `${moveClipId}:end`
            ),
            snapToleranceFrames,
            snapEnabled,
            dragState.snapTargetId,
            ev.altKey
          )
        : snapFrame(raw, snapTargets, snapToleranceFrames, snapEnabled);
    const prevSnapped = dragState.snappedFrame;
    const prevTarget = dragState.mode === 'move' ? dragState.targetTrackId : '';
    dragState = {
      ...dragState,
      rawFrame: raw,
      snappedFrame: snap.frame,
      snapTargetId: snap.targetId,
      ...(dragState.mode === 'move'
        ? {
            moved: dragState.moved || !isTimelineClick(dragState.startX, ev.clientX),
            targetTrackId,
            trackShiftPx,
          }
        : {}),
    };
    if (snap.frame !== prevSnapped || targetTrackId !== prevTarget) {
      onDragDraftUpdate(
        dragState.mode === 'roll' ? dragState.leftClipId : dragState.clipId,
        snap.frame
      );
    }
  }

  async function handleWindowPointerUp(ev?: PointerEvent) {
    scrubbing = false;
    if (fadeDrag) {
      finishFadeDrag(ev);
      return;
    }
    if (marqueeDrag) {
      finishMarqueeDrag(ev);
      return;
    }
    if (rangeDrag) {
      const finished = rangeDrag;
      rangeDrag = null;
      // A click is decided by press/release distance too, so a transient
      // pointermove during a click does not turn it into a range selection.
      const clicked =
        !finished.moved ||
        (ev !== undefined && isTimelineClick(finished.startX, ev.clientX, 5));
      if (clicked) {
        // Seek to the exact clicked frame; snapping is for drag edits, not a click
        // (otherwise a click near the current playhead snaps back and appears dead).
        onSeek(laneFrameFromClientX(finished.startX));
        if (!finished.fromRuler) onRangeChange(null);
        return;
      }
      const next = resolveRangeDrag({
        anchorFrame: finished.anchorFrame,
        currentFrame: finished.currentFrame,
        totalFrames,
      });
      onRangeChange(next);
      return;
    }
    if (!dragState) return;
    const finished = dragState;
    dragState = null;
    onDragDraftUpdate(null, null);
    if (
      finished.snappedFrame === finished.origFrame &&
      !(finished.mode === 'move' && finished.targetTrackId !== finished.originTrackId)
    ) {
      return;
    }

    if (finished.mode === 'move') {
      if (!finished.moved) return;
      const targetTrackChanged = finished.targetTrackId !== finished.originTrackId;
      if (finished.clipIds.length > 1) {
        const deltaFrames = clampGroupMoveDelta(
          project.timeline.clips,
          finished.clipIds,
          finished.snappedFrame - finished.origFrame
        );
        const originIndex = finished.trackBounds.findIndex((b) => b.id === finished.originTrackId);
        const targetIndex = finished.trackBounds.findIndex((b) => b.id === finished.targetTrackId);
        const trackDelta =
          originIndex >= 0 && targetIndex >= 0 ? targetIndex - originIndex : 0;
        const moves = finished.clipIds
          .map((id) => {
            const clip = project.timeline.clips.find((c) => c.clip_id === id);
            if (!clip) return null;
            let nextTrackId = clip.track_id;
            if (trackDelta !== 0) {
              const ci = finished.trackBounds.findIndex((b) => b.id === clip.track_id);
              const ti = ci >= 0 ? ci + trackDelta : -1;
              if (ti >= 0 && ti < finished.trackBounds.length) {
                nextTrackId = finished.trackBounds[ti].id;
              }
            }
            const nextStart = Math.max(0, clip.tl_range.start.num + deltaFrames);
            return {
              clip_id: id,
              new_start: makeRationalTime(nextStart, fps),
              target_track_id: nextTrackId !== clip.track_id ? nextTrackId : null,
            };
          })
          .filter((m): m is NonNullable<typeof m> => m !== null);
        if (targetTrackChanged) onSelectTrack(finished.targetTrackId);
        if (moves.length > 0) onCommand({ MoveClips: { moves } });
      } else {
        if (targetTrackChanged) onSelectTrack(finished.targetTrackId);
        onPointerIntent({
          DragMoveClip: {
            clip_id: finished.clipId,
            target_time: makeRationalTime(finished.snappedFrame, fps),
            target_track_id: targetTrackChanged ? finished.targetTrackId : null,
            // UI already resolved snapping (including hysteresis/Alt bypass); send
            // no snap targets so the committed frame matches the drag preview.
            snap_targets: [],
          },
        });
      }
    } else if (finished.mode === 'edge') {
      const resp = await onPointerIntent({
        DragEdge: {
          clip_id: finished.clipId,
          edge: finished.edge,
          target_time: makeRationalTime(finished.snappedFrame, fps),
          ripple: false,
          snap_targets: snapTargets,
        },
      });
      const clips =
        (resp as { project?: { timeline?: { clips?: JsonClip[] } } } | null)?.project?.timeline
          ?.clips ?? project.timeline.clips;
      onSelectClips(reconcileClipSelection([finished.clipId], clips));
    } else {
      const resp = await onPointerIntent({
        DragRoll: {
          left_clip_id: finished.leftClipId,
          right_clip_id: finished.rightClipId,
          target_time: makeRationalTime(finished.snappedFrame, fps),
          snap_targets: snapTargets,
        },
      });
      const clips =
        (resp as { project?: { timeline?: { clips?: JsonClip[] } } } | null)?.project?.timeline
          ?.clips ?? project.timeline.clips;
      onSelectClips(reconcileClipSelection([finished.leftClipId, finished.rightClipId], clips));
    }
  }

  function clipBoxGeometry(clip: JsonClip, baseLeftPx: number, baseWidthPx: number) {
    const drag = dragState;
    if (!drag) return { leftPx: baseLeftPx, widthPx: baseWidthPx, transform: undefined as string | undefined };
    if (drag.mode === 'move' && drag.clipIds.includes(clip.clip_id)) {
      return {
        leftPx: baseLeftPx,
        widthPx: baseWidthPx,
        transform: `translate(${((drag.snappedFrame - drag.origFrame) / fpsVal) * pxPerSec}px, ${drag.trackShiftPx}px)`,
      };
    }
    if (drag.mode === 'edge' && drag.clipId === clip.clip_id) {
      const range = resolveEdgeDragRange(
        clip.tl_range.start.num,
        clip.tl_range.end.num,
        drag.edge,
        drag.snappedFrame
      );
      return {
        leftPx: frameToX(range.start, pxPerSec, fps, scrollPx),
        widthPx: Math.max(8, ((range.end - range.start) / fpsVal) * pxPerSec),
        transform: undefined,
      };
    }
    if (drag.mode === 'roll') {
      if (clip.clip_id === drag.leftClipId) {
        const right = project.timeline.clips.find((c) => c.clip_id === drag.rightClipId);
        const range = resolveRollDragRange(
          clip.tl_range.start.num,
          clip.tl_range.end.num,
          right?.tl_range.end.num ?? clip.tl_range.end.num + 1,
          drag.snappedFrame
        );
        return {
          leftPx: baseLeftPx,
          widthPx: Math.max(8, ((range.leftEnd - clip.tl_range.start.num) / fpsVal) * pxPerSec),
          transform: undefined,
        };
      }
      if (clip.clip_id === drag.rightClipId) {
        const left = project.timeline.clips.find((c) => c.clip_id === drag.leftClipId);
        const range = resolveRollDragRange(
          left?.tl_range.start.num ?? clip.tl_range.start.num - 1,
          left?.tl_range.end.num ?? clip.tl_range.start.num,
          clip.tl_range.end.num,
          drag.snappedFrame
        );
        return {
          leftPx: frameToX(range.rightStart, pxPerSec, fps, scrollPx),
          widthPx: Math.max(8, ((clip.tl_range.end.num - range.rightStart) / fpsVal) * pxPerSec),
          transform: undefined,
        };
      }
    }
    return { leftPx: baseLeftPx, widthPx: baseWidthPx, transform: undefined as string | undefined };
  }

  function handleClipClick(ev: MouseEvent, clip: JsonClip) {
    ev.stopPropagation();
    if (suppressClipClick) {
      suppressClipClick = false;
      return;
    }
    onSelectTrack(clip.track_id);
    if (toolMode === 'razor') {
      let rawFrame: number;
      if (focusRef) {
        const rect = focusRef.getBoundingClientRect();
        rawFrame = resolveRazorSplitFrame({
          clip,
          clientX: ev.clientX,
          timelineLeftPx: rect.left,
          headerWidthPx: 190,
          pxPerSec,
          fps,
          scrollPx,
          snapTargets,
          snapToleranceFrames,
          snapEnabled,
        });
      } else {
        const rect = (ev.currentTarget as HTMLElement | null)?.getBoundingClientRect();
        const ratio = rect && rect.width > 0 ? (ev.clientX - rect.left) / rect.width : 0.5;
        const dur = clip.tl_range.end.num - clip.tl_range.start.num;
        rawFrame = Math.max(
          clip.tl_range.start.num + 1,
          Math.min(clip.tl_range.end.num - 1, clip.tl_range.start.num + Math.round(ratio * dur))
        );
      }
      const suffix = Date.now().toString(36);
      onPointerIntent({
        RazorClick: {
          track_id: clip.track_id,
          clip_id: clip.clip_id,
          target_time: makeRationalTime(rawFrame, fps),
          left_clip_id: clip.clip_id,
          right_clip_id: `${clip.clip_id}_r_${suffix}`,
          snap_targets: filterRazorSnapTargets(clip.clip_id, snapTargets),
        },
      });
      onSeek(rawFrame);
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
    onSeek(laneFrameFromClientX(ev.clientX));
  }

  function openClipContextMenu(ev: MouseEvent, clip: JsonClip) {
    ev.preventDefault();
    ev.stopPropagation();
    const clipIds = selectedClipIds.includes(clip.clip_id) ? [...selectedClipIds] : [clip.clip_id];
    clipContextMenu = { x: ev.clientX, y: ev.clientY, clipIds };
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

  function rulerMajorStepFrames(): number {
    return Math.max(
      15,
      Math.round((fpsVal * (pxPerSec < 25 ? 5 : pxPerSec < 80 ? 2 : 1)))
    );
  }
  function rulerMinorStepFrames(): number {
    return Math.max(1, Math.round(rulerMajorStepFrames() / 5));
  }
  function rulerTicks(): number[] {
    const stepFrames = rulerMajorStepFrames();
    const first = Math.floor(visibleWindow.startF / stepFrames) * stepFrames;
    const ticks: number[] = [];
    for (let f = Math.max(0, first); f <= visibleWindow.endF; f += stepFrames) {
      ticks.push(f);
    }
    return ticks;
  }

  const keyboardClipId = $derived(
    resolveTimelineClipId(
      project.timeline.clips,
      sortedTracks,
      selectedClipIds,
      playheadFrame,
      selectedTrackId
    )
  );
  const selectedClipForStatus = $derived(
    project.timeline.clips.find((clip) => selectedClipIds.includes(clip.clip_id)) ?? null
  );
  const canSplitAtPlayhead = $derived(
    project.timeline.clips.some(
      (clip) => clip.tl_range.start.num < playheadFrame && playheadFrame < clip.tl_range.end.num
    )
  );
  const canDeleteClip = $derived(Boolean(keyboardClipId || selectedClipForStatus));

  function clipAriaLabel(clip: JsonClip): string {
    const track = sortedTracks.find((t) => t.track_id === clip.track_id);
    const clipLabel = clipDisplayLabel(clip);
    const trackLabel = track ? trackLabelFor(track) : tr('트랙', 'Track', 'トラック');
    const startFrame = clip.tl_range.start.num;
    const durationFrames = Math.max(0, clip.tl_range.end.num - startFrame);
    // Korean wording matches formatClipAccessibleLabel exactly.
    const base = tr(
      `클립 ${clipLabel}, 트랙 ${trackLabel}, 시작 ${formatTimecode(startFrame, fps)}, 길이 ${formatTimecode(durationFrames, fps)} (${durationFrames}프레임)`,
      `Clip ${clipLabel}, track ${trackLabel}, start ${formatTimecode(startFrame, fps)}, length ${formatTimecode(durationFrames, fps)} (${durationFrames} frames)`,
      `クリップ ${clipLabel}、トラック ${trackLabel}、開始 ${formatTimecode(startFrame, fps)}、長さ ${formatTimecode(durationFrames, fps)}（${durationFrames}フレーム）`,
    );
    const lock = clipLockStrength(clip);
    const disabled = clip.enabled === false ? tr(', 비활성화됨', ', disabled', '、無効') : '';
    if (lock === 'HARD_LOCK') return `${base}${disabled}${tr(', 하드 잠금 보호 중', ', hard-lock protected', '、ハードロックで保護中')}`;
    if (lock === 'AI_GUARD') return `${base}${disabled}${tr(', AI 보호 중', ', AI protected', '、AIで保護中')}`;
    return `${base}${disabled}`;
  }

  function keyToClipMove(key: string): TimelineNavMove | null {
    switch (key) {
      case 'ArrowLeft':
        return 'left';
      case 'ArrowRight':
        return 'right';
      case 'ArrowUp':
        return 'up';
      case 'ArrowDown':
        return 'down';
      case 'Home':
        return 'first';
      case 'End':
        return 'last';
      default:
        return null;
    }
  }

  function ensureClipVisible(clip: JsonClip) {
    const laneWidth = Math.max(120, viewportWidthPx - 190);
    const clipX = frameToX(clip.tl_range.start.num, pxPerSec, fps, scrollPx);
    const clipW = Math.max(
      8,
      ((clip.tl_range.end.num - clip.tl_range.start.num) / fpsVal) * pxPerSec
    );
    let nextScroll = scrollPx;
    if (clipX < 0) {
      nextScroll = scrollPx + clipX - 24;
    } else if (clipX + clipW > laneWidth) {
      nextScroll = scrollPx + clipX + clipW - laneWidth + 24;
    }
    const maxScroll = Math.max(0, (totalFrames / fpsVal) * pxPerSec - viewportWidthPx * 0.4);
    nextScroll = Math.max(0, Math.min(maxScroll, Math.round(nextScroll)));
    if (nextScroll !== scrollPx) {
      onZoomScrollChange(pxPerSec, nextScroll);
    }
  }

  function selectClipByKeyboard(clip: JsonClip) {
    onSelectTrack(clip.track_id);
    onSelectClips([clip.clip_id]);
    ensureClipVisible(clip);
  }

  function navigateClip(move: TimelineNavMove, currentClipIdOverride?: string) {
    const clips = project.timeline.clips;
    if (clips.length === 0) return;
    const validSelected =
      selectedClipIds.find((id) => clips.some((clip) => clip.clip_id === id)) ?? null;
    const currentId = currentClipIdOverride ?? validSelected;
    if (!currentId && move !== 'first' && move !== 'last') {
      const initialId = resolveTimelineClipId(
        clips,
        sortedTracks,
        selectedClipIds,
        playheadFrame,
        selectedTrackId
      );
      const initialClip = clips.find((clip) => clip.clip_id === initialId);
      if (initialClip) selectClipByKeyboard(initialClip);
      return;
    }
    const nextId = moveTimelineClipSelection(clips, sortedTracks, currentId, move);
    if (!nextId) return;
    const nextClip = clips.find((clip) => clip.clip_id === nextId);
    if (nextClip) selectClipByKeyboard(nextClip);
  }

  function handleViewportKeydown(ev: KeyboardEvent) {
    // Only handle keys when the viewport itself owns focus; child controls handle their own.
    if (ev.target !== ev.currentTarget) return;
    if (ev.key === 'Escape' && effectiveRange) {
      ev.preventDefault();
      ev.stopPropagation();
      onRangeChange(null);
      return;
    }
    if (effectiveRange && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && !ev.metaKey && !ev.ctrlKey) {
      ev.preventDefault();
      ev.stopPropagation();
      onRangeChange(
        nudgeRange(effectiveRange, ev.key, {
          totalFrames,
          shiftKey: ev.shiftKey,
          altKey: ev.altKey,
        })
      );
      return;
    }
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey) return;
    const move = keyToClipMove(ev.key);
    if (!move) return;
    ev.preventDefault();
    ev.stopPropagation();
    navigateClip(move);
  }

  function handleClipKeydown(ev: KeyboardEvent, clip: JsonClip) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      ev.stopPropagation();
      selectClipByKeyboard(clip);
      return;
    }
    // Shift+Arrow stays available to the global ±5f shortcuts.
    if (ev.shiftKey) return;
    const move = keyToClipMove(ev.key);
    if (!move) return;
    ev.preventDefault();
    ev.stopPropagation();
    navigateClip(move, clip.clip_id);
  }

  function handleTrackHeaderKeydown(ev: KeyboardEvent, track: JsonTrack) {
    if (!ev.metaKey && !ev.ctrlKey && !ev.altKey && (ev.key === 's' || ev.key === 'S')) {
      ev.preventDefault();
      ev.stopPropagation();
      onSelectTrack(track.track_id);
      onCommand({ SetTrackSolo: { track_id: track.track_id, enabled: !track.solo } });
      return;
    }
    if (!ev.metaKey && !ev.ctrlKey && !ev.altKey && (ev.key === 'm' || ev.key === 'M')) {
      ev.preventDefault();
      ev.stopPropagation();
      onSelectTrack(track.track_id);
      onCommand({ SetTrackMuted: { track_id: track.track_id, enabled: !track.muted } });
      return;
    }
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault();
    ev.stopPropagation();
    onSelectTrack(track.track_id);
  }

  function handleRulerKeydown(ev: KeyboardEvent) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const pageStep = Math.max(1, Math.round(fpsVal));
    let nextFrame: number | null = null;
    switch (ev.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        nextFrame = playheadFrame - 1;
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        nextFrame = playheadFrame + 1;
        break;
      case 'PageDown':
        nextFrame = playheadFrame - pageStep;
        break;
      case 'PageUp':
        nextFrame = playheadFrame + pageStep;
        break;
      case 'Home':
        nextFrame = 0;
        break;
      case 'End':
        nextFrame = totalFrames;
        break;
      default:
        return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    onSeek(Math.max(0, Math.min(totalFrames, nextFrame)));
  }
</script>

<svelte:window
  onpointermove={handleWindowPointerMove}
  onpointerup={handleWindowPointerUp}
  onclick={() => (clipContextMenu = null)}
  onkeydown={(e) => {
    if (e.key === 'Escape') clipContextMenu = null;
  }}
/>

<section class="timeline-shell" data-testid="timeline-panel" data-tool-mode={toolMode}>
  <div class="tl-toolbar" data-testid="timeline-toolbar">
    <div class="tool-group">
      <button
        type="button"
        class="tbtn icon-only"
        class:active={toolMode === 'select'}
        aria-pressed={toolMode === 'select'}
        aria-label={tr('선택 도구', 'Selection tool', '選択ツール')}
        title={tr(`선택 도구 (${keyHint('ACT-12', 'A')})`, `Selection tool (${keyHint('ACT-12', 'A')})`, `選択ツール (${keyHint('ACT-12', 'A')})`)}
        onclick={() => onToolModeChange('select')}
      >
        <EditorIcon name="cursor" size={15} />
      </button>
      <button
        type="button"
        class="tbtn icon-only"
        class:active={toolMode === 'razor'}
        aria-pressed={toolMode === 'razor'}
        aria-label={tr('면도날 도구', 'Razor tool', 'ブレードツール')}
        title={tr(`면도날 도구 (${keyHint('ACT-13', 'B')})`, `Razor tool (${keyHint('ACT-13', 'B')})`, `ブレードツール (${keyHint('ACT-13', 'B')})`)}
        onclick={() => onToolModeChange('razor')}
      >
        <EditorIcon name="razor" size={15} />
      </button>
      <span class="tool-divider" aria-hidden="true"></span>
      <button
        type="button"
        class="tbtn icon-only"
        data-testid="timeline-split-btn"
        disabled={!canSplitAtPlayhead}
        aria-label={tr(`플레이헤드에서 분할 (${keyHint('ACT-11', 'Cmd+B')})`, `Split at playhead (${keyHint('ACT-11', 'Cmd+B')})`, `プレイヘッドで分割 (${keyHint('ACT-11', 'Cmd+B')})`)}
        title={tr(`플레이헤드에서 분할 (${keyHint('ACT-11', 'Cmd+B')})`, `Split at playhead (${keyHint('ACT-11', 'Cmd+B')})`, `プレイヘッドで分割 (${keyHint('ACT-11', 'Cmd+B')})`)}
        onclick={() => onSplitAtPlayhead?.()}
      >
        <EditorIcon name="split" size={15} />
      </button>
      <button
        type="button"
        class="tbtn icon-only"
        data-testid="timeline-ripple-delete-btn"
        disabled={!canDeleteClip}
        aria-label={tr(`선택 클립 리플 삭제 (Delete / ${keyHint('ACT-18', 'Shift+⌫')})`, `Ripple-delete selected clip (Delete / ${keyHint('ACT-18', 'Shift+⌫')})`, `選択クリップをリップル削除 (Delete / ${keyHint('ACT-18', 'Shift+⌫')})`)}
        title={tr(`선택 클립 리플 삭제 — 뒤 클립을 당김 (Delete / ${keyHint('ACT-18', 'Shift+⌫')})`, `Ripple-delete selected clip — pulls following clips (Delete / ${keyHint('ACT-18', 'Shift+⌫')})`, `選択クリップをリップル削除 — 後続クリップを引き寄せる (Delete / ${keyHint('ACT-18', 'Shift+⌫')})`)}
        onclick={() => onDeleteRipple?.()}
      >
        <EditorIcon name="trash" size={15} />
      </button>
      <span class="tool-divider" aria-hidden="true"></span>
      <button
        type="button"
        class="tbtn icon-only"
        data-testid="timeline-snap-toggle"
        data-snap-scope="global"
        class:active={snapEnabled}
        aria-pressed={snapEnabled}
        aria-label={tr(`전역 스냅 ${snapEnabled ? '켜짐' : '꺼짐'}`, `Global snap ${snapEnabled ? 'on' : 'off'}`, `全体スナップ ${snapEnabled ? 'オン' : 'オフ'}`)}
        title={tr(`전역 스냅 ${snapEnabled ? 'ON' : 'OFF'} (${keyHint('ACT-23', 'N')})`, `Global snap ${snapEnabled ? 'ON' : 'OFF'} (${keyHint('ACT-23', 'N')})`, `全体スナップ ${snapEnabled ? 'ON' : 'OFF'} (${keyHint('ACT-23', 'N')})`)}
        onclick={onToggleSnap}
      >
        <EditorIcon name="snap" size={15} />
      </button>
      <button
        type="button"
        class="tbtn icon-only"
        data-testid="timeline-overlap-mode-toggle"
        class:active={overlapMode}
        aria-pressed={overlapMode}
        aria-label={tr(`중첩 페이드 전환 ${overlapMode ? '켜짐' : '꺼짐'}`, `Overlap fade transition ${overlapMode ? 'on' : 'off'}`, `重なりフェード切替 ${overlapMode ? 'オン' : 'オフ'}`)}
        title={tr(`중첩 모드: 클립을 겹치면 겹침 길이만큼 크로스페이드 (${overlapMode ? 'ON' : 'OFF'})`, `Overlap mode: overlapping clips crossfade over the overlap length (${overlapMode ? 'ON' : 'OFF'})`, `重なりモード: クリップを重ねると重なった長さだけクロスフェード (${overlapMode ? 'ON' : 'OFF'})`)}
        onclick={() => onToggleOverlapMode?.()}
      >
        <EditorIcon name="overlap" size={15} />
      </button>
      {#if moveRejectNote}<span class="move-reject" data-testid="move-reject-note" role="alert">{moveRejectNote}</span>{/if}
      <label class="height-ctl" title={tr('클립 높이 (썸네일/파형 비율)', 'Clip height (thumbnail/waveform ratio)', 'クリップの高さ（サムネイル/波形の比率）')}>
        <input
          type="range"
          min="36"
          max="96"
          step="4"
          bind:value={clipHeightPx}
          aria-label={tr('클립 높이', 'Clip height', 'クリップの高さ')}
          data-testid="clip-height-slider"
        />
        <span>{clipHeightPx}px</span>
      </label>
    </div>

    <div class="tool-group">
      <div class="zoom-cluster" role="group" aria-label={tr('타임라인 줌', 'Timeline zoom', 'タイムラインのズーム')} title={`Zoom ${pxPerSec.toFixed(0)}px/s · LOD ${currentLod}`}>
        <button
          type="button"
          class="tbtn icon-only zoom-btn"
          aria-label={tr('타임라인 축소', 'Zoom out timeline', 'タイムラインを縮小')}
          title={tr('축소', 'Zoom out', '縮小')}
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
          <EditorIcon name="zoom-out" size={15} />
        </button>
        <span class="zoom-readout" data-testid="timeline-zoom-readout" title={`Zoom ${pxPerSec.toFixed(0)}px/s · LOD ${currentLod}`}>
          {pxPerSec.toFixed(0)}px/s
        </span>
        <button
          type="button"
          class="tbtn icon-only zoom-btn"
          aria-label={tr('타임라인 확대', 'Zoom in timeline', 'タイムラインを拡大')}
          title={tr('확대', 'Zoom in', '拡大')}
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
          <EditorIcon name="zoom-in" size={15} />
        </button>
      </div>
    </div>
  </div>

  {#if overlayModel.active || overlayModel.lockZones.length > 0}
    <div class="tl-overlay-legend" data-testid="timeline-overlay-legend" aria-hidden="true">
      {#if overlayModel.active}
        <span class="ov-pill candidate">
          {tr(`후보 오버레이 (읽기 전용 · ${overlayModel.hypothesisLabel}${overlayModel.stale ? ' · STALE' : ''})`, `Candidate overlay (read-only · ${overlayModel.hypothesisLabel}${overlayModel.stale ? ' · STALE' : ''})`, `候補オーバーレイ（読み取り専用 · ${overlayModel.hypothesisLabel}${overlayModel.stale ? ' · STALE' : ''})`)}
        </span>
        <span class="ov-pill bundle">{tr(`번들 ${overlayModel.summary.bundleCount}`, `Bundles ${overlayModel.summary.bundleCount}`, `バンドル ${overlayModel.summary.bundleCount}`)}</span>
        <span class="ov-pill diff">{tr(`Diff 구간 ${overlayModel.summary.diffOpCount}`, `Diff ranges ${overlayModel.summary.diffOpCount}`, `Diff区間 ${overlayModel.summary.diffOpCount}`)}</span>
        {#if overlayModel.summary.splitMarkerCount > 0}
          <span class="ov-pill split">{tr(`분할 +${overlayModel.summary.splitMarkerCount}`, `Split +${overlayModel.summary.splitMarkerCount}`, `分割 +${overlayModel.summary.splitMarkerCount}`)}</span>
        {/if}
        {#if overlayModel.summary.removedBoundaryCount > 0}
          <span class="ov-pill removed">{tr(`경계 제거 ${overlayModel.summary.removedBoundaryCount}`, `Boundary removals ${overlayModel.summary.removedBoundaryCount}`, `境界削除 ${overlayModel.summary.removedBoundaryCount}`)}</span>
        {/if}
        {#if overlayModel.summary.predictedAiGuardCount > 0}
          <span class="ov-pill pred-ai">{tr(`예고 AI 보호 ${overlayModel.summary.predictedAiGuardCount}`, `Predicted AI protection ${overlayModel.summary.predictedAiGuardCount}`, `予測AI保護 ${overlayModel.summary.predictedAiGuardCount}`)}</span>
        {/if}
        {#if overlayModel.outsideAllowedDiffs !== null}
          <span class="ov-pill" class:ok={overlayModel.outsideAllowedDiffs === 0}>
            {tr(`허용 외 diff=${overlayModel.outsideAllowedDiffs}`, `Outside-allowed diff=${overlayModel.outsideAllowedDiffs}`, `許可外diff=${overlayModel.outsideAllowedDiffs}`)}
          </span>
        {/if}
      {:else}
        <span class="ov-pill base">{tr('원안 (Orig · 읽기 전용 잠금 표시)', 'Original (Orig · read-only lock display)', '原案（Orig · 読み取り専用ロック表示）')}</span>
      {/if}
      {#if overlayModel.summary.hardLockCount > 0}
        <span class="ov-pill hard">{tr(`하드 잠금 ${overlayModel.summary.hardLockCount}`, `Hard locks ${overlayModel.summary.hardLockCount}`, `ハードロック ${overlayModel.summary.hardLockCount}`)}</span>
      {/if}
      {#if overlayModel.summary.aiGuardCount > 0}
        <span class="ov-pill ai">{tr(`AI 보호 ${overlayModel.summary.aiGuardCount}`, `AI protection ${overlayModel.summary.aiGuardCount}`, `AI保護 ${overlayModel.summary.aiGuardCount}`)}</span>
      {/if}
    </div>
  {/if}

  {#if magneticPreview}
    <div class="mag-confirm" data-testid="magnetic-confirm-bar">
      <span>
        {tr('트랙 ', 'Track ', 'トラック ')}<strong>{magneticPreviewTrackLabel}</strong>
        {tr('마그네틱 모드 → ', 'Magnetic mode → ', 'マグネティックモード → ')}<strong>{magneticPreview.nextEnabled ? tr('켜짐', 'On', 'オン') : tr('꺼짐', 'Off', 'オフ')}</strong>{tr(' 확인', ' — confirm', ' を確認')}
        {tr(`(잠금 영향 ${magneticPreview.plan.lock_impacts.length}건 · 리플 이동 ${magneticPreview.plan.ripple_shifts.length}건)`, `(lock impacts ${magneticPreview.plan.lock_impacts.length} · ripple shifts ${magneticPreview.plan.ripple_shifts.length})`, `（ロック影響 ${magneticPreview.plan.lock_impacts.length}件 · リップル移動 ${magneticPreview.plan.ripple_shifts.length}件）`)}
      </span>
      <div class="tool-group">
        <button
          type="button"
          class="tbtn icon-only active"
          aria-label={tr('마그네틱 모드 전환 확정', 'Confirm magnetic mode change', 'マグネティックモード切替を確定')}
          title={tr('마그네틱 모드 전환 확정', 'Confirm magnetic mode change', 'マグネティックモード切替を確定')}
          onclick={confirmMagneticToggle}
        >
          <EditorIcon name="check" size={15} />
        </button>
        <button
          type="button"
          class="tbtn icon-only"
          aria-label={tr('마그네틱 모드 전환 취소', 'Cancel magnetic mode change', 'マグネティックモード切替をキャンセル')}
          title={tr('마그네틱 모드 전환 취소 (Esc)', 'Cancel magnetic mode change (Esc)', 'マグネティックモード切替をキャンセル (Esc)')}
          onclick={() => (magneticPreview = null)}
        >
          <EditorIcon name="clear" size={15} />
        </button>
      </div>
    </div>
  {/if}

  <div
    bind:this={focusRef}
    bind:clientWidth={viewportWidthPx}
    tabindex="0"
    role="application"
    aria-label={tr('타임라인 편집 영역. 방향키로 클립 선택 이동, Home/End로 처음/끝 클립, Shift+방향키는 프레임 이동.', 'Timeline editing area. Arrow keys move clip selection, Home/End go to the first/last clip, Shift+arrow keys move by frame.', 'タイムライン編集エリア。方向キーでクリップ選択を移動、Home/Endで最初/最後のクリップ、Shift+方向キーでフレーム移動。')}
    aria-activedescendant={keyboardClipId ? `tl-clip-${keyboardClipId}` : undefined}
    class="tl-viewport"
    data-testid="timeline-focus-target"
    onwheel={handleWheel}
    onkeydown={handleViewportKeydown}
    onpointermove={handleTimelinePointerMove}
    onpointerleave={handleTimelinePointerLeave}
  >
    <span class="sr-only" role="status" aria-live="polite">
      {selectedClipForStatus ? clipAriaLabel(selectedClipForStatus) : ''}
    </span>
    <!-- Marker & Time Ruler -->
    <div class="tl-row ruler-row">
      <div class="track-header ruler-head">
        <strong>{tr('마커 · 눈금자', 'Markers · Ruler', 'マーカー · ルーラー')}</strong>
        <span class="sub-info" data-testid="beat-marker-summary">
          {tr(`${project.timeline.markers.beats.length} beats · 강박 ${beatStrongCount} · 약박 ${beatWeakCount}`, `${project.timeline.markers.beats.length} beats · strong beats ${beatStrongCount} · weak beats ${beatWeakCount}`, `${project.timeline.markers.beats.length} beats · 強拍 ${beatStrongCount} · 弱拍 ${beatWeakCount}`)}
        </span>
        <span class="beat-legend" data-testid="beat-legend" aria-label={tr('강박 약박 표시', 'Strong and weak beat indicators', '強拍・弱拍の表示')}>
          <em class="strong">◆ {tr('강박', 'Strong beat', '強拍')}</em>
          <em class="weak">◇ {tr('약박', 'Weak beat', '弱拍')}</em>
        </span>
      </div>
      <div
        class="track-lane ruler-lane"
        style={`--ruler-x0:${frameToX(0, pxPerSec, fps, scrollPx)}px;--ruler-major:${Math.max(4, frameToX(rulerMajorStepFrames(), pxPerSec, fps, scrollPx) - frameToX(0, pxPerSec, fps, scrollPx))}px;--ruler-minor:${Math.max(2, frameToX(rulerMinorStepFrames(), pxPerSec, fps, scrollPx) - frameToX(0, pxPerSec, fps, scrollPx))}px;`}
        role="slider"
        tabindex="0"
        aria-label={tr('플레이헤드 위치', 'Playhead position', 'プレイヘッド位置')}
        aria-valuenow={playheadFrame}
        aria-valuemin={0}
        aria-valuemax={totalFrames}
        aria-valuetext={formatTimecode(playheadFrame, fps)}
        onkeydown={handleRulerKeydown}
        onpointerdown={(e) => startRangeDrag(e, null, true)}
      >
        {#each rulerTicks() as f (f)}
          <div class="tick" style="left: {frameToX(f, pxPerSec, fps, scrollPx)}px">
            <span>{formatTimecode(f, fps)}</span>
          </div>
        {/each}
        {#if visualizerEnergy.length > 0}
          <div class="vis-energy-ribbon" data-testid="timeline-energy-ribbon" aria-label={tr('비트·에너지 비주얼', 'Beat and energy visual', 'ビート・エネルギー表示')}>
            {#each visualizerEnergy as e, i (i)}
              {@const fr = Math.round((i / Math.max(1, visualizerFramesPerSec)) * fpsVal)}
              <span
                class="vis-energy-bar"
                style={`left:${frameToX(fr, pxPerSec, fps, scrollPx)}px;height:${Math.max(3, Math.round((e ?? 0) * 30))}px`}
                title={tr(`에너지 ${Math.round((e ?? 0) * 100)}%`, `Energy ${Math.round((e ?? 0) * 100)}%`, `エネルギー ${Math.round((e ?? 0) * 100)}%`)}
              ></span>
            {/each}
            {#each visualizerBeatTimes as bt, i (i)}
              {@const fr = Math.round(bt * fpsVal)}
              <span
                class="vis-beat-tick"
                style={`left:${frameToX(fr, pxPerSec, fps, scrollPx)}px`}
                title={tr(`비트 ${bt.toFixed(2)}s`, `Beat ${bt.toFixed(2)}s`, `ビート ${bt.toFixed(2)}s`)}
              ></span>
            {/each}
          </div>
        {/if}
        {#if effectiveRange}
          {@const rsx = frameToX(effectiveRange.startFrame, pxPerSec, fps, scrollPx)}
          {@const rex = frameToX(effectiveRange.endFrame, pxPerSec, fps, scrollPx)}
          <div
            class="range-band ruler-band"
            style="left:{rsx}px;width:{Math.max(2, rex - rsx)}px"
            data-testid="timeline-range-selection"
            data-start-frame={effectiveRange.startFrame}
            data-end-frame={effectiveRange.endFrame}
            aria-hidden="true"
          >
            <span class="range-frame-tag start" data-testid="range-start-frame">F:{effectiveRange.startFrame}</span>
            <span class="range-frame-tag end" data-testid="range-end-frame">F:{effectiveRange.endFrame}</span>
          </div>
        {/if}

        <!-- Song sections -->
        {#each project.timeline.markers.song_sections as sec (sec.section_id)}
          {@const x = frameToX(sec.tl_range.start.num, pxPerSec, fps, scrollPx)}
          {@const w = Math.max(24, ((sec.tl_range.end.num - sec.tl_range.start.num) / fpsVal) * pxPerSec)}
          <div class="section-band" style="left:{x}px;width:{w}px" title={sectionLabelDisplay(sec.label)}>
            {sectionLabelDisplay(sec.label)}
          </div>
        {/each}

        <!-- Dialogue pauses (Shorts) -->
        {#each project.timeline.markers.dialogue_pauses as pause (pause.pause_id)}
          {@const x = frameToX(pause.tl_range.start.num, pxPerSec, fps, scrollPx)}
          {@const w = Math.max(8, ((pause.tl_range.end.num - pause.tl_range.start.num) / fpsVal) * pxPerSec)}
          <div class="pause-band" style="left:{x}px;width:{w}px" title="Dialogue Pause"></div>
        {/each}

        <!-- Beats (strong/downbeat vs weak accents) -->
        {#each project.timeline.markers.beats as beat, beatIndex (beat.beat_id)}
          {@const isDownbeat = beat.is_downbeat === true}
          {@const isWeak = beat.is_downbeat === false}
          <button
            type="button"
            class="marker-pin beat"
            class:downbeat={isDownbeat}
            class:weak={isWeak}
            class:auto={beat.source === 'auto'}
            class:verified={beat.human_verified}
            data-beat-strength={isDownbeat ? 'downbeat' : isWeak ? 'weak' : 'unset'}
            data-testid={`beat-marker-${beat.beat_id}`}
            style="left: {frameToX(beat.time.num, pxPerSec, fps, scrollPx)}px"
            title={tr(`비트 ${beatIndex + 1} (${beat.kind === 'downbeat_grid' ? '박자 그리드' : beat.kind === 'choreo_cue' ? '안무 큐' : beat.kind === 'part_boundary' ? '파트 경계' : beat.kind})${isDownbeat ? ' · 강박' : isWeak ? ' · 약박' : ''} @ ${beat.time.num}f`, `Beat ${beatIndex + 1} (${beat.kind === 'downbeat_grid' ? 'Beat grid' : beat.kind === 'choreo_cue' ? 'Choreography cue' : beat.kind === 'part_boundary' ? 'Part boundary' : beat.kind})${isDownbeat ? ' · strong beat' : isWeak ? ' · weak beat' : ''} @ ${beat.time.num}f`, `ビート ${beatIndex + 1} (${beat.kind === 'downbeat_grid' ? '拍グリッド' : beat.kind === 'choreo_cue' ? '振付キュー' : beat.kind === 'part_boundary' ? 'パート境界' : beat.kind})${isDownbeat ? ' · 強拍' : isWeak ? ' · 弱拍' : ''} @ ${beat.time.num}f`)}
            onclick={(e) => {
              e.stopPropagation();
              onSelectBeat(beat.beat_id);
              onSeek(beat.time.num);
            }}
          >
            {isDownbeat ? '◆' : isWeak ? '◇' : (beat.cut_intent ? '◆' : '◇')}
          </button>
        {/each}

        <!-- Vocal sync anchors -->
        {#each project.timeline.markers.vocal_sync_anchors as anchor, anchorIndex (anchor.anchor_id)}
          <button
            type="button"
            class="marker-pin anchor"
            class:human={anchor.verified_by === 'human'}
            style="left: {frameToX(anchor.song_time.num, pxPerSec, fps, scrollPx)}px"
            title={tr(`보컬 앵커 ${anchorIndex + 1} (${anchor.verified_by === 'human' ? '사람 검증됨' : '검증 필요'})`, `Vocal anchor ${anchorIndex + 1} (${anchor.verified_by === 'human' ? 'human-verified' : 'needs verification'})`, `ボーカルアンカー ${anchorIndex + 1}（${anchor.verified_by === 'human' ? '人が検証済み' : '検証が必要'}）`)}
            onclick={(e) => {
              e.stopPropagation();
              onSeek(anchor.song_time.num);
            }}
          >
            ●
          </button>
        {/each}

        <!-- Reversal points (Shorts) -->
        {#each project.timeline.markers.reversal_points as rev, revIndex (rev.point_id)}
          <button
            type="button"
            class="marker-pin reversal"
            style="left: {frameToX(rev.first_frame_time.num, pxPerSec, fps, scrollPx)}px"
            title={tr(`반전점 ${revIndex + 1} @ ${rev.first_frame_time.num}f`, `Reversal point ${revIndex + 1} @ ${rev.first_frame_time.num}f`, `反転点 ${revIndex + 1} @ ${rev.first_frame_time.num}f`)}
            onclick={(e) => {
              e.stopPropagation();
              onSeek(rev.first_frame_time.num);
            }}
          >
            ⚑
          </button>
        {/each}

        <!-- User timeline markers (point/range, editor-only, never rendered) -->
        {#each userMarkers as marker, markerIndex (marker.id)}
          {#if marker.kind === 'range'}
            {@const ux = frameToX(marker.startFrame, pxPerSec, fps, scrollPx)}
            {@const uw = Math.max(4, frameToX(marker.endFrame, pxPerSec, fps, scrollPx) - ux)}
            <button
              type="button"
              class="user-marker-band"
              data-testid={`user-marker-${marker.id}`}
              data-marker-kind="range"
              style={`left:${ux}px;width:${uw}px;border-color:${colorHex(marker.color)}`}
              title={tr(`${marker.name || `마커 ${markerIndex + 1}`} (${marker.startFrame}–${marker.endFrame}f)`, `${marker.name || `Marker ${markerIndex + 1}`} (${marker.startFrame}–${marker.endFrame}f)`, `${marker.name || `マーカー ${markerIndex + 1}`} (${marker.startFrame}–${marker.endFrame}f)`)}
              onclick={(e) => {
                e.stopPropagation();
                onSeek(marker.startFrame);
              }}
            >
              <span>{marker.name || tr('범위', 'Range', '範囲')}</span>
            </button>
          {:else}
            <button
              type="button"
              class="marker-pin user"
              data-testid={`user-marker-${marker.id}`}
              data-marker-kind="point"
              style={`left:${frameToX(marker.startFrame, pxPerSec, fps, scrollPx)}px;border-color:${colorHex(marker.color)}`}
              title={tr(`${marker.name || `마커 ${markerIndex + 1}`} @ ${marker.startFrame}f`, `${marker.name || `Marker ${markerIndex + 1}`} @ ${marker.startFrame}f`, `${marker.name || `マーカー ${markerIndex + 1}`} @ ${marker.startFrame}f`)}
              onclick={(e) => {
                e.stopPropagation();
                onSeek(marker.startFrame);
              }}
            >
              ◆
            </button>
          {/if}
        {/each}
      </div>
    </div>

    <!-- Track Rows -->
    {#each sortedTracks as track (track.track_id)}
      <div
        class="tl-row"
        class:track-tone-video={trackTone(track.kind) === 'video'}
        class:track-tone-master={trackTone(track.kind) === 'master'}
        class:track-tone-guide={trackTone(track.kind) === 'guide'}
        class:track-tone-subtitle={trackTone(track.kind) === 'subtitle'}
        style="min-height:{clipHeightPx + 8}px"
        class:active-track={selectedTrackId === track.track_id}
        class:track-muted={track.muted}
        class:track-solo={track.solo}
        class:track-solo-masked={anySoloTrack && !track.solo && !track.muted}
        class:drop-target={dragState?.mode === 'move' && dragState.targetTrackId === track.track_id && dragState.targetTrackId !== dragState.originTrackId}
        data-track-id={track.track_id}
        data-track-kind={track.kind}
        data-track-tone={trackTone(track.kind)}
        ondragover={(e) => e.preventDefault()}
        ondrop={(e) => handleTrackDrop(e, track)}
        role="region"
        aria-label={trackDisplayLabel(track)}
      >
        <div
          class="track-header"
          role="button"
          tabindex="0"
          aria-label={tr(`${trackDisplayLabel(track)} 트랙 선택`, `Select ${trackDisplayLabel(track)} track`, `${trackDisplayLabel(track)}トラックを選択`)}
          aria-pressed={selectedTrackId === track.track_id}
          onclick={() => onSelectTrack(track.track_id)}
          onkeydown={(e) => handleTrackHeaderKeydown(e, track)}
        >
          <div class="th-top">
            <strong>{trackDisplayLabel(track)}</strong>
          </div>
          <div class="th-badges">
            <button
              type="button"
              class="th-icon-btn solo-toggle"
              class:on={track.solo}
              aria-pressed={track.solo}
              aria-keyshortcuts="S"
              aria-label={tr(`트랙 솔로 ${track.solo ? '켜짐' : '꺼짐'}`, `Track solo ${track.solo ? 'on' : 'off'}`, `トラックソロ ${track.solo ? 'オン' : 'オフ'}`)}
              title={tr(`트랙 솔로 (S) — ${track.solo ? '켜짐' : '꺼짐'}`, `Track solo (S) — ${track.solo ? 'on' : 'off'}`, `トラックソロ (S) — ${track.solo ? 'オン' : 'オフ'}`)}
              data-testid={`track-solo-toggle-${track.track_id}`}
              onclick={(e) => {
                e.stopPropagation();
                onCommand({
                  SetTrackSolo: {
                    track_id: track.track_id,
                    enabled: !track.solo,
                  },
                });
              }}
            >
              <EditorIcon name="solo" size={13} />
            </button>
            <button
              type="button"
              class="th-icon-btn mute-toggle"
              class:on={track.muted}
              aria-pressed={track.muted}
              aria-keyshortcuts="M"
              aria-label={tr(`트랙 뮤트 ${track.muted ? '켜짐' : '꺼짐'}`, `Track mute ${track.muted ? 'on' : 'off'}`, `トラックミュート ${track.muted ? 'オン' : 'オフ'}`)}
              title={tr(`트랙 뮤트 (M) — ${track.muted ? '켜짐' : '꺼짐'}`, `Track mute (M) — ${track.muted ? 'on' : 'off'}`, `トラックミュート (M) — ${track.muted ? 'オン' : 'オフ'}`)}
              data-testid={`track-mute-toggle-${track.track_id}`}
              onclick={(e) => {
                e.stopPropagation();
                onCommand({
                  SetTrackMuted: {
                    track_id: track.track_id,
                    enabled: !track.muted,
                  },
                });
              }}
            >
              <EditorIcon name="mute" size={13} />
            </button>
            {#if isGuideTrack(track)}
              <button
                type="button"
                class="th-icon-btn guide"
                disabled
                aria-label={tr('가이드 트랙은 출력에서 자동 제외', 'Guide tracks are automatically excluded from export', 'ガイドトラックは出力から自動的に除外されます')}
                title={tr('가이드 트랙은 출력에서 자동 제외', 'Guide tracks are automatically excluded from export', 'ガイドトラックは出力から自動的に除外されます')}
                data-testid={`track-guide-badge-${track.track_id}`}
              >
                <EditorIcon name="export" size={13} />
              </button>
            {:else}
              <button
                type="button"
                class="th-icon-btn export-toggle"
                class:on={track.export_enabled}
                class:warn={!track.export_enabled}
                aria-pressed={track.export_enabled}
                aria-label={tr(`트랙 출력 ${track.export_enabled ? '켜짐' : '꺼짐'}`, `Track export ${track.export_enabled ? 'on' : 'off'}`, `トラック出力 ${track.export_enabled ? 'オン' : 'オフ'}`)}
                title={tr(`트랙 출력 ${track.export_enabled ? '켜짐' : '꺼짐'}`, `Track export ${track.export_enabled ? 'on' : 'off'}`, `トラック出力 ${track.export_enabled ? 'オン' : 'オフ'}`)}
                data-testid={`track-export-toggle-${track.track_id}`}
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
                <EditorIcon name="export" size={13} />
              </button>
            {/if}
            <button
              type="button"
              class="th-icon-btn magnetic-toggle"
              class:on={track.magnetic_mode}
              aria-pressed={track.magnetic_mode}
              aria-label={tr(`트랙 마그네틱 모드 ${track.magnetic_mode ? '켜짐' : '꺼짐'}`, `Track magnetic mode ${track.magnetic_mode ? 'on' : 'off'}`, `トラックのマグネティックモード ${track.magnetic_mode ? 'オン' : 'オフ'}`)}
              title={tr(`트랙 마그네틱 모드 ${track.magnetic_mode ? '켜짐' : '꺼짐'} — 리플 이동 기본`, `Track magnetic mode ${track.magnetic_mode ? 'on' : 'off'} — ripple move by default`, `トラックのマグネティックモード ${track.magnetic_mode ? 'オン' : 'オフ'} — 既定でリップル移動`)}
              data-testid={`track-magnetic-toggle-${track.track_id}`}
              onclick={(e) => {
                e.stopPropagation();
                requestMagneticToggle(track);
              }}
            >
              <EditorIcon name="magnet" size={13} />
            </button>
          </div>
        </div>

        <div class="track-lane" onpointerdown={(e) => startMarqueeDrag(e, track.track_id)}>
          <div
            class="range-rail"
            data-testid={`range-rail-${track.track_id}`}
            title={tr('드래그해서 시간 구간 선택 (Shift+클립 드래그도 가능)', 'Drag to select a time range (Shift+drag on a clip also works)', 'ドラッグして時間範囲を選択（Shift+クリップのドラッグも可能）')}
            onpointerdown={(e) => startRangeDrag(e, track.track_id)}
          ></div>
          {#if effectiveRange}
            {@const trsx = frameToX(effectiveRange.startFrame, pxPerSec, fps, scrollPx)}
            {@const trex = frameToX(effectiveRange.endFrame, pxPerSec, fps, scrollPx)}
            <div
              class="range-band track-band"
              style="left:{trsx}px;width:{Math.max(2, trex - trsx)}px"
              data-testid={`range-track-band-${track.track_id}`}
              aria-hidden="true"
            ></div>
          {/if}
          {#if track.kind === 'subtitle'}
            {#each project.timeline.subtitles as sub (sub.subtitle_id)}
              {@const sx = frameToX(sub.tl_range.start.num, pxPerSec, fps, scrollPx)}
              {@const sw = Math.max(16, ((sub.tl_range.end.num - sub.tl_range.start.num) / fpsVal) * pxPerSec)}
              <button
                type="button"
                class="clip-box subtitle-box"
                style="left:{sx}px;width:{sw}px"
                onpointerdown={(e) => e.stopPropagation()}
                onclick={(e) => {
                  onSelectSubtitle(sub.subtitle_id);
                  onSeek(laneFrameFromClientX(e.clientX));
                }}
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
              {@const plan = stripPlan(cw)}
              {@const geom = clipBoxGeometry(clip, cx, cw)}
              {@const fadeState = fadeDisplayState(clip)}
              {@const weddingSlot = weddingSlotForClip(clip, track)}
              {@const weddingHatch = weddingSlot?.hatch === true}
              {@const clipFrames = Math.max(1, clip.tl_range.end.num - clip.tl_range.start.num)}
              {@const fadeInPct = Math.min(100, Math.max(0, ((fadeState.fadeInSeconds * fpsVal) / clipFrames) * 100))}
              {@const fadeOutPct = Math.min(100, Math.max(0, ((fadeState.fadeOutSeconds * fpsVal) / clipFrames) * 100))}
              <div
                class="clip-box"
                class:wedding-hatch={weddingHatch}
                class:selected={selectedClipIds.includes(clip.clip_id)}
                class:clip-disabled={clip.enabled === false}
                class:hard-lock={lock === 'HARD_LOCK'}
                class:ai-guard={lock === 'AI_GUARD'}
                class:dragging={dragState !== null && (
                  (dragState.mode === 'move' && dragState.clipIds.includes(clip.clip_id)) ||
                  (dragState.mode === 'edge' && dragState.clipId === clip.clip_id) ||
                  (dragState.mode === 'roll' && (dragState.leftClipId === clip.clip_id || dragState.rightClipId === clip.clip_id))
                )}
                style="left:{geom.leftPx}px;width:{geom.widthPx}px"
                id={`tl-clip-${clip.clip_id}`}
                role="button"
                tabindex={keyboardClipId === clip.clip_id ? 0 : -1}
                aria-label={clipAriaLabel(clip)}
                aria-pressed={selectedClipIds.includes(clip.clip_id)}
                data-clip-id={clip.clip_id}
                data-wedding-slot={weddingSlot?.slotId ?? undefined}
                data-wedding-state={weddingSlot?.state ?? undefined}
                data-hatch={weddingSlot ? (weddingHatch ? 'true' : 'false') : undefined}
                data-enabled={clip.enabled !== false}
                data-testid={`clip-body-${clip.clip_id}`}
                style:transform={geom.transform}
                onpointerdown={(e) => startMoveDrag(e, clip)}
                onclick={(e) => handleClipClick(e, clip)}
                oncontextmenu={(e) => openClipContextMenu(e, clip)}
                onkeydown={(e) => handleClipKeydown(e, clip)}
              >
                <!-- Fade regions + corner fade handles -->
                {#if fadeState.fadeInSeconds > 0}
                  <div
                    class="fade-region in"
                    style="width:{fadeInPct}%"
                    data-testid={`clip-fade-in-region-${clip.clip_id}`}
                    data-fade-seconds={fadeState.fadeInSeconds}
                    aria-hidden="true"
                  ></div>
                {/if}
                {#if fadeState.fadeOutSeconds > 0}
                  <div
                    class="fade-region out"
                    style="width:{fadeOutPct}%"
                    data-testid={`clip-fade-out-region-${clip.clip_id}`}
                    data-fade-seconds={fadeState.fadeOutSeconds}
                    aria-hidden="true"
                  ></div>
                {/if}
                <div
                  class="fade-handle left"
                  class:active={fadeState.fadeInSeconds > 0}
                  role="slider"
                  aria-label={tr(`${clipDisplayLabel(clip)} 페이드 인 길이`, `${clipDisplayLabel(clip)} fade-in length`, `${clipDisplayLabel(clip)} フェードインの長さ`)}
                  aria-valuemin="0"
                  aria-valuemax={Math.round(((clip.tl_range.end.num - clip.tl_range.start.num) / fpsVal) * 100) / 100}
                  aria-valuenow={Math.round(fadeState.fadeInSeconds * 100) / 100}
                  title={tr(`페이드 인 ${fadeState.fadeInSeconds.toFixed(2)}초 — 클릭 후 안쪽으로 드래그`, `Fade in ${fadeState.fadeInSeconds.toFixed(2)}s — click and drag inward`, `フェードイン ${fadeState.fadeInSeconds.toFixed(2)}秒 — クリックして内側へドラッグ`)}
                  data-testid={`fade-handle-in-${clip.clip_id}`}
                  data-fade-seconds={fadeState.fadeInSeconds}
                  onpointerdown={(e) => startFadeDrag(e, clip, 'in')}
                  onclick={(e) => e.stopPropagation()}
                ></div>
                <div
                  class="fade-handle right"
                  class:active={fadeState.fadeOutSeconds > 0}
                  role="slider"
                  aria-label={tr(`${clipDisplayLabel(clip)} 페이드 아웃 길이`, `${clipDisplayLabel(clip)} fade-out length`, `${clipDisplayLabel(clip)} フェードアウトの長さ`)}
                  aria-valuemin="0"
                  aria-valuemax={Math.round(((clip.tl_range.end.num - clip.tl_range.start.num) / fpsVal) * 100) / 100}
                  aria-valuenow={Math.round(fadeState.fadeOutSeconds * 100) / 100}
                  title={tr(`페이드 아웃 ${fadeState.fadeOutSeconds.toFixed(2)}초 — 클릭 후 안쪽으로 드래그`, `Fade out ${fadeState.fadeOutSeconds.toFixed(2)}s — click and drag inward`, `フェードアウト ${fadeState.fadeOutSeconds.toFixed(2)}秒 — クリックして内側へドラッグ`)}
                  data-testid={`fade-handle-out-${clip.clip_id}`}
                  data-fade-seconds={fadeState.fadeOutSeconds}
                  onpointerdown={(e) => startFadeDrag(e, clip, 'out')}
                  onclick={(e) => e.stopPropagation()}
                ></div>

                <!-- Left Trim Handle -->
                <div
                  class="edge-handle left"
                  onpointerdown={(e) => startEdgeDrag(e, clip, 'Start')}
                ></div>

                <div class="clip-label">
                  <span class="clip-name">{clipDisplayLabel(clip)}</span>
                  {#if clip.enabled === false}
                    <span class="disabled-tag">OFF</span>
                  {/if}
                  {#if (clip.effects?.length ?? 0) > 0}
                    <span class="fx-tag" data-testid={`clip-fx-badge-${clip.clip_id}`}>
                      FX {(clip.effects ?? []).filter((l) => l.enabled !== false && l.bypass !== true).length}/{(clip.effects ?? []).length}
                    </span>
                  {/if}
                  {#if isDetachedAudioClip(clip)}
                    <span class="fx-tag audio-tag" data-testid={`clip-detached-audio-badge-${clip.clip_id}`}>{tr('분리 오디오', 'Detached audio', '分離オーディオ')}</span>
                  {:else if clip.audio_link.linked_audio_clip_id}
                    <span class="fx-tag audio-tag" data-testid={`clip-audio-detached-badge-${clip.clip_id}`}>{tr('오디오 분리됨', 'Audio detached', 'オーディオ分離済み')}</span>
                  {/if}
                  {#if lock === 'HARD_LOCK'}
                    <span class="lock-tag hard">🔒 {tr('하드', 'Hard', 'ハード')}</span>
                  {:else if lock === 'AI_GUARD'}
                    <span class="lock-tag ai">🛡 {tr('AI 보호', 'AI protection', 'AI保護')}</span>
                  {/if}
                </div>

                {#if weddingHatch && weddingSlot}
                  {@const weddingSlotIndex = weddingSlots.findIndex((s) => s.slotId === weddingSlot.slotId)}
                  {@const weddingSlotLabel = tr(`슬롯 ${weddingSlotIndex >= 0 ? weddingSlotIndex + 1 : ''}`, `Slot ${weddingSlotIndex >= 0 ? weddingSlotIndex + 1 : ''}`, `スロット ${weddingSlotIndex >= 0 ? weddingSlotIndex + 1 : ''}`).trim()}
                  <div class="wedding-hatch-overlay" data-testid={`clip-hatch-${clip.clip_id}`} aria-label={tr(`${weddingSlotLabel} 미통과 · 해치 · ${weddingStateDisplay(weddingSlot)}`, `${weddingSlotLabel} not passed · hatch · ${weddingStateDisplay(weddingSlot)}`, `${weddingSlotLabel} 未通過 · ハッチ · ${weddingStateDisplay(weddingSlot)}`)}>
                    <strong>{weddingSlotLabel} · {tr('미통과 · 해치', 'Not passed · Hatch', '未通過 · ハッチ')}</strong>
                    <span>{weddingStateDisplay(weddingSlot)}</span>
                  </div>
                {/if}

                {#if !weddingHatch && clipIsVisual(clip) && !plan.thumbnailsOmitted}
                  <div
                    class="filmstrip"
                    data-testid="clip-filmstrip"
                    data-thumb-count={plan.thumbCount}
                    data-strip-mode={plan.mode}
                    style="height:{plan.thumbHeightPx}px"
                    aria-hidden="true"
                  >
                    {#each filmstripFrames(clip.tl_range.start.num, clip.tl_range.end.num, plan.thumbCount) as frame, idx (filmstripThumbKey(clip, frame, idx))}
                      {@const thumbKey = filmstripThumbKey(clip, frame, idx)}
                      <span class="thumb-slot" style="width:{plan.thumbWidthPx}px">
                        {#if filmstripThumbStates[thumbKey] !== 'loaded'}<span class="thumb-loading" aria-hidden="true"></span>{/if}
                        <img use:trackThumb={thumbKey} class:loaded={filmstripThumbStates[thumbKey] === 'loaded'} src={thumbUrl(frame, clip)} alt="" loading="lazy" decoding="async" fetchpriority="low" draggable="false" onload={(e) => loadFilmstripThumb(e, thumbKey)} onerror={(e) => retryFilmstripThumb(e, frame, clip, idx, thumbKey)} />
                      </span>
                    {/each}
                  </div>
                {/if}
                {#if !weddingHatch && peaks && peaks.length > 0}
                  <div
                    class="wf-strip"
                    data-testid="clip-waveform"
                    data-bar-count={plan.waveformBarCount}
                    style="height:{plan.waveformHeightPx}px"
                    aria-hidden="true"
                  >
                    {#each resamplePeaks(peaks, plan.waveformBarCount) as [mn, mx], idx (idx)}
                      {@const hPct = Math.min(100, Math.max(6, Math.round(((mx - mn) / 65536) * 100)))}
                      <span class="wf-bar" style="height:{hPct}%"></span>
                    {/each}
                  </div>
                {:else if !weddingHatch && clipHasAudio(clip) && !clipIsVisual(clip)}
                  <div class="wf-strip wf-loading" style="height:{plan.waveformHeightPx}px" aria-hidden="true"></div>
                {/if}

                <!-- Right Trim Handle or Roll Seam -->
                <div
                  class="edge-handle right"
                  onpointerdown={(e) => startEdgeDrag(e, clip, 'End')}
                ></div>
                {#if rightAdj}
                  <div
                    class="roll-handle"
                    title={tr('롤 편집 드래그', 'Drag for roll edit', 'ロール編集ドラッグ')}
                    onpointerdown={(e) => startRollDrag(e, clip, rightAdj)}
                  ></div>
                {/if}
              </div>
            {/each}

            <!-- Read-only Lock Zones (HARD_LOCK / AI_GUARD) -->
            {#each overlayModel.lockZones.filter((z) => z.trackIds.includes(track.track_id)) as lz (`${lz.lockId}:${lz.startFrame}`)}
              {@const lx = frameToX(lz.startFrame, pxPerSec, fps, scrollPx)}
              {@const lw = Math.max(4, ((lz.endFrame - lz.startFrame) / fpsVal) * pxPerSec)}
              <div
                class="tl-overlay-lock"
                class:hard={lz.strength === 'HARD_LOCK'}
                class:ai={lz.strength === 'AI_GUARD'}
                style="left:{lx}px;width:{lw}px"
                aria-hidden="true"
                data-testid={`tl-lock-overlay-${lz.lockId}`}
              >
                <span class="ov-tag">{lz.strength === 'HARD_LOCK' ? tr('🔒 하드 잠금', '🔒 Hard lock', '🔒 ハードロック') : tr('🛡 AI 보호', '🛡 AI protection', '🛡 AI保護')}</span>
              </div>
            {/each}

            <!-- Read-only Candidate Allowed Ranges, Bundles, Diffs, Splits, Predicted AI_GUARD -->
            {#if overlayModel.active}
              {#each overlayModel.allowedRanges.filter((ar) => ar.trackIds.includes(track.track_id)) as ar, idx (`ar:${idx}:${ar.startFrame}`)}
                {@const ax = frameToX(ar.startFrame, pxPerSec, fps, scrollPx)}
                {@const aw = Math.max(6, ((ar.endFrame - ar.startFrame) / fpsVal) * pxPerSec)}
                <div
                  class="tl-overlay-allowed"
                  style="left:{ax}px;width:{aw}px"
                  aria-hidden="true"
                  data-testid="tl-allowed-overlay"
                >
                  <span class="ov-tag">{tr(`허용 [${ar.startFrame},${ar.endFrame})`, `Allowed [${ar.startFrame},${ar.endFrame})`, `許可 [${ar.startFrame},${ar.endFrame})`)}</span>
                </div>
              {/each}

              {#each overlayModel.bundleOverlays.filter((b) => b.targetTrackIds.includes(track.track_id)) as bnd, bndIndex (bnd.bundleId)}
                {@const bx = frameToX(bnd.startFrame, pxPerSec, fps, scrollPx)}
                {@const bw = Math.max(6, ((bnd.endFrame - bnd.startFrame) / fpsVal) * pxPerSec)}
                <div
                  class="tl-overlay-bundle"
                  class:selected={bnd.selected && !bnd.rejected}
                  class:rejected={bnd.rejected}
                  style="left:{bx}px;width:{bw}px"
                  aria-hidden="true"
                  data-testid={`tl-bundle-overlay-${bnd.bundleId}`}
                >
                  <span class="ov-tag">{tr(`후보 ${bndIndex + 1}`, `Candidate ${bndIndex + 1}`, `候補 ${bndIndex + 1}`)}</span>
                </div>

                {#each bnd.flashRanges as fr, fi (`fl:${bnd.bundleId}:${fi}`)}
                  {@const fx = frameToX(fr.startFrame, pxPerSec, fps, scrollPx)}
                  {@const fw = Math.max(4, ((fr.endFrame - fr.startFrame) / fpsVal) * pxPerSec)}
                  <div
                    class="tl-overlay-flash"
                    style="left:{fx}px;width:{fw}px"
                    aria-hidden="true"
                  >
                    <span class="ov-tag">&lt;=3f</span>
                  </div>
                {/each}

                {#each bnd.splitFrames as sf (`sp:${bnd.bundleId}:${sf}`)}
                  <div
                    class="tl-overlay-split"
                    style="left:{frameToX(sf, pxPerSec, fps, scrollPx)}px"
                    aria-hidden="true"
                  >
                    <span class="ov-cut-tag">✂ {sf}f</span>
                  </div>
                {/each}

                {#each bnd.dependencyFrames as df (`dp:${bnd.bundleId}:${df}`)}
                  <div
                    class="tl-overlay-dep"
                    style="left:{frameToX(df, pxPerSec, fps, scrollPx)}px"
                    aria-hidden="true"
                  >
                    <span class="ov-cut-tag">🔗 {df}f</span>
                  </div>
                {/each}
              {/each}

              {#each overlayModel.diffOverlays.filter((d) => d.trackId === track.track_id) as dop, di (`diff:${di}:${dop.startFrame}`)}
                {@const dx = frameToX(dop.startFrame, pxPerSec, fps, scrollPx)}
                {@const dw = Math.max(6, ((dop.endFrame - dop.startFrame) / fpsVal) * pxPerSec)}
                <div
                  class="tl-overlay-diff"
                  class:out-of-range={!dop.withinAllowed}
                  style="left:{dx}px;width:{dw}px"
                  aria-hidden="true"
                  data-testid="tl-diff-overlay"
                >
                  <span class="ov-tag">DIFF {dop.opKind}</span>
                </div>

                {#each dop.boundariesAdded as af (`add:${di}:${af}`)}
                  <div
                    class="tl-overlay-cut-added"
                    style="left:{frameToX(af, pxPerSec, fps, scrollPx)}px"
                    aria-hidden="true"
                  >
                    <span class="ov-cut-tag">+{af}f</span>
                  </div>
                {/each}

                {#each dop.boundariesRemoved as rf (`rem:${di}:${rf}`)}
                  <div
                    class="tl-overlay-cut-removed"
                    style="left:{frameToX(rf, pxPerSec, fps, scrollPx)}px"
                    aria-hidden="true"
                  >
                    <span class="ov-cut-tag removed">✕{rf}f</span>
                  </div>
                {/each}
              {/each}

              {#each overlayModel.predictedAutoLocks.filter((al) => al.trackIds.includes(track.track_id)) as pal (`pal:${pal.lockId}`)}
                {@const px = frameToX(pal.startFrame, pxPerSec, fps, scrollPx)}
                {@const pw = Math.max(6, ((pal.endFrame - pal.startFrame) / fpsVal) * pxPerSec)}
                <div
                  class="tl-overlay-predicted-lock"
                  style="left:{px}px;width:{pw}px"
                  aria-hidden="true"
                  data-testid={`tl-pred-lock-${pal.lockId}`}
                >
                  <span class="ov-tag">🛡 {tr(`예고 ${pal.strength}`, `Predicted ${pal.strength}`, `予測 ${pal.strength}`)}</span>
                </div>
              {/each}
            {/if}
          {/if}
        </div>
      </div>
    {/each}

    <!-- Title plate track (PT01): shows persisted title range on the timeline -->
    {#if titlePlates.length > 0}
      <div
        class="tl-row track-tone-title"
        data-testid="timeline-title-track"
        data-track-id="trk_title"
        data-track-kind="title"
        data-title-count={titlePlates.length}
        style="min-height:{clipHeightPx + 8}px"
        role="region"
        aria-label={tr('타이틀', 'Title', 'タイトル')}
      >
        <div class="track-header" data-testid="timeline-title-track-header">
          <div class="th-top">
            <strong>{tr('타이틀', 'Title', 'タイトル')}</strong>
          </div>
          <div class="th-badges">
            <span class="title-track-badge" data-testid="timeline-title-track-count">{titlePlates.length}</span>
          </div>
        </div>
        <div class="track-lane" data-testid="timeline-title-lane" onpointerdown={(e) => e.stopPropagation()}>
          {#each titlePlates as plate (plate.id)}
            {@const tpStart = Math.max(0, Number(plate.animation?.startFrame ?? 0))}
            {@const tpDur = Math.max(1, Number(plate.animation?.durationFrames ?? 0))}
            {@const tpEnd = tpStart + tpDur}
            {@const tpX = frameToX(tpStart, pxPerSec, fps, scrollPx)}
            {@const tpW = Math.max(18, ((tpEnd - tpStart) / fpsVal) * pxPerSec)}
            {@const tpActive = plate.id === titleActiveId && titleLayerEnabled && plate.enabled !== false}
            <button
              type="button"
              class="clip-box titleplate-box"
              class:titleplate-active={tpActive}
              class:titleplate-disabled={plate.enabled === false || !titleLayerEnabled}
              style="left:{tpX}px;width:{tpW}px"
              data-testid={`timeline-title-segment-${plate.id}`}
              data-title-id={plate.id}
              data-start-frame={tpStart}
              data-end-frame={tpEnd}
              data-active={tpActive ? 'true' : 'false'}
              aria-label={tr(`타이틀 구간 ${tpStart}–${tpEnd}프레임 ${plate.fields?.groomName ?? ''} · ${plate.fields?.brideName ?? ''}`, `Title range ${tpStart}–${tpEnd} frames ${plate.fields?.groomName ?? ''} · ${plate.fields?.brideName ?? ''}`, `タイトル区間 ${tpStart}–${tpEnd}フレーム ${plate.fields?.groomName ?? ''} · ${plate.fields?.brideName ?? ''}`)}
              onclick={(e) => {
                e.stopPropagation();
                onSeek(tpStart);
                onSelectTitlePlate?.(plate.id);
              }}
              onpointerdown={(e) => e.stopPropagation()}
            >
              <span class="clip-label">
                <span class="clip-name">
                  {tr('타이틀', 'Title', 'タイトル')} · {plate.fields?.groomName ?? ''} · {plate.fields?.brideName ?? ''}
                </span>
              </span>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Bottom empty area: click to seek, drag to select a range -->
    <div
      class="timeline-bottom-space"
      role="slider"
      tabindex="-1"
      aria-label={tr('트랙 아래 여백에서 플레이헤드 위치 선택', 'Select playhead position in the empty area below tracks', 'トラック下の余白でプレイヘッド位置を選択')}
      aria-valuenow={playheadFrame}
      aria-valuemin={0}
      aria-valuemax={totalFrames}
      aria-valuetext={formatTimecode(playheadFrame, fps)}
      data-testid="timeline-bottom-space"
      title={tr('클릭해서 편집 라인 이동 · 드래그해서 구간 선택', 'Click to move the edit line · Drag to select a range', 'クリックで編集ラインを移動 · ドラッグで範囲を選択')}
      onpointerdown={(e) => startRangeDrag(e, null)}
    ></div>

    <!-- Drag-select marquee box -->
    {#if marqueeDrag && marqueeDrag.moved}
      {@const mrect = normalizeMarqueeRect({
        startX: marqueeDrag.startX,
        startY: marqueeDrag.startY,
        currentX: marqueeDrag.currentX,
        currentY: marqueeDrag.currentY,
      })}
      <div
        class="marquee-box"
        data-testid="timeline-marquee-box"
        data-left={Math.round(mrect.left)}
        data-top={Math.round(mrect.top)}
        data-width={Math.round(mrect.width)}
        data-height={Math.round(mrect.height)}
        style={`left:${mrect.left}px;top:${mrect.top + (focusRef?.scrollTop ?? 0)}px;width:${mrect.width}px;height:${mrect.height}px`}
      >
        <span class="marquee-tag">{tr('드래그 선택', 'Drag selection', 'ドラッグ選択')}</span>
      </div>
    {/if}

    <!-- Snap Guide Line & Drag Ghost -->
    {#if dragState}
      <div
        class="snap-line"
        class:snapped={dragState.snapTargetId !== null}
        style="left: {190 + frameToX(dragState.snappedFrame, pxPerSec, fps, scrollPx)}px"
      >
        <span class="ghost-tag" data-testid="timeline-drag-hud">
          {dragState.mode === 'edge' ? tr('트림', 'Trim', 'トリム') : dragState.mode === 'roll' ? tr('롤', 'Roll', 'ロール') : dragState.mode === 'move' && dragState.clipIds.length > 1 ? tr(`다중 ${dragState.clipIds.length}개 이동`, `Move ${dragState.clipIds.length} clips`, `${dragState.clipIds.length}個を移動`) : tr('이동', 'Move', '移動')}
          → {dragState.snappedFrame}f
          {#if dragState.snapTargetId} · {snapTargetLabel(dragState.snapTargetId)}{tr(' 스냅', ' snap', ' スナップ')}{/if}
          {tr('· Esc 취소 · Alt 스냅 해제', '· Esc to cancel · Alt to disable snap', '· Escでキャンセル · Altでスナップ解除')}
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
    {#if toolMode === 'razor' && razorHoverFrame !== null}
      <div
        class="razor-guide-line"
        data-testid="razor-guide-line"
        data-frame={razorHoverFrame}
        style="left: {190 + frameToX(razorHoverFrame, pxPerSec, fps, scrollPx)}px"
      >
        <span class="razor-guide-tag">{razorHoverFrame}f</span>
      </div>
    {/if}
    <div
      class="playhead-line"
      data-testid="playhead-line"
      data-frame={playheadFrame}
      style="left: {Math.round(190 + frameToX(playheadFrame, pxPerSec, fps, scrollPx))}px"
    ></div>
  </div>
  {#if clipContextMenu}
    <div
      class="tl-context-menu"
      role="menu"
      data-testid="timeline-context-menu"
      style="left:{clipContextMenu.x}px;top:{clipContextMenu.y}px"
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        data-testid="timeline-toggle-enabled-menu-item"
        title={tr('선택 클립 비활성화/활성화 (V)', 'Disable/enable selected clips (V)', '選択クリップを無効化/有効化 (V)')}
        onclick={() => {
          const ids = clipContextMenu?.clipIds ?? [];
          clipContextMenu = null;
          if (ids.length === 0) return;
          const targets = project.timeline.clips.filter((c) => ids.includes(c.clip_id));
          const nextEnabled = !targets.every((c) => c.enabled !== false);
          onCommand({ SetClipEnabled: { clip_ids: ids, enabled: nextEnabled } });
        }}
      >
        <EditorIcon name="clip" size={14} />
        <span>{tr('선택 클립 비활성화/활성화', 'Disable/enable selected clips', '選択クリップを無効化/有効化')}</span>
        <span class="tl-menu-shortcut">V</span>
      </button>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={project.timeline.clips
          .filter((c) => (clipContextMenu?.clipIds ?? []).includes(c.clip_id))
          .every((c) => c.audio_link.muted)}
        data-testid="timeline-toggle-muted-menu-item"
        title={tr('선택 클립 음소거/음소거 해제', 'Mute/unmute selected clips', '選択クリップをミュート/ミュート解除')}
        onclick={() => {
          const ids = clipContextMenu?.clipIds ?? [];
          clipContextMenu = null;
          const targets = project.timeline.clips.filter((c) => ids.includes(c.clip_id));
          if (targets.length === 0) return;
          const nextMuted = !targets.every((c) => c.audio_link.muted);
          for (const c of targets) {
            onCommand({
              SetClipAudioMix: {
                clip_id: c.clip_id,
                gain_milli_db: c.audio_link.gain_milli_db ?? 0,
                muted: nextMuted,
                fade_in_frames:
                  c.transition_in?.kind === 'fade_in'
                    ? c.transition_in.spans_adjacent_frames
                    : 0,
                fade_out_frames:
                  c.transition_out?.kind === 'fade_out'
                    ? c.transition_out.spans_adjacent_frames
                    : 0,
              },
            });
          }
        }}
      >
        <EditorIcon name="mute" size={14} />
        <span>
          {project.timeline.clips
            .filter((c) => (clipContextMenu?.clipIds ?? []).includes(c.clip_id))
            .every((c) => c.audio_link.muted)
            ? tr('음소거 해제', 'Unmute', 'ミュート解除')
            : tr('음소거', 'Mute', 'ミュート')}
        </span>
        {#if project.timeline.clips
          .filter((c) => (clipContextMenu?.clipIds ?? []).includes(c.clip_id))
          .every((c) => c.audio_link.muted)}
          <span class="tl-menu-shortcut" aria-hidden="true">✓</span>
        {/if}
      </button>
      <button
        type="button"
        role="menuitem"
        data-testid="timeline-detach-audio-menu-item"
        title={tr('오디오 분리 (Alt+A)', 'Detach audio (Alt+A)', 'オーディオを分離 (Alt+A)')}
        disabled={detachAudioTargets(clipContextMenu.clipIds).length === 0}
        onclick={() => {
          const ids = detachAudioTargets(clipContextMenu?.clipIds ?? []);
          clipContextMenu = null;
          if (ids.length === 0) return;
          onDetachAudio?.(ids);
        }}
      >
        <EditorIcon name="detach" size={14} />
        <span>{tr('오디오 분리', 'Detach audio', 'オーディオを分離')}</span>
        <span class="tl-menu-shortcut">Alt+A</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-testid="timeline-reattach-audio-menu-item"
        title={tr('오디오 다시 연결 (Alt+Shift+A)', 'Reattach audio (Alt+Shift+A)', 'オーディオを再接続 (Alt+Shift+A)')}
        disabled={reattachAudioTargets(clipContextMenu.clipIds).length === 0}
        onclick={() => {
          const ids = reattachAudioTargets(clipContextMenu?.clipIds ?? []);
          clipContextMenu = null;
          if (ids.length === 0) return;
          onReattachAudio?.(ids);
        }}
      >
        <EditorIcon name="audio" size={14} />
        <span>{tr('오디오 다시 연결', 'Reattach audio', 'オーディオを再接続')}</span>
        <span class="tl-menu-shortcut">Alt+Shift+A</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-testid="timeline-sound-align-menu-item"
        title={tr('사운드 위치 정렬', 'Align to sound position', 'サウンド位置に整列')}
        onclick={() => {
          const ids = clipContextMenu?.clipIds ?? [];
          clipContextMenu = null;
          onSoundAlign?.(ids);
        }}
      >
        <EditorIcon name="sound-align" size={14} />
        <span>{tr('사운드 위치 정렬', 'Align to sound position', 'サウンド位置に整列')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-testid="timeline-replace-menu-item"
        title={tr('선택 클립 교체 (동일길이)', 'Replace selected clip (same length)', '選択クリップを置換（同じ長さ）')}
        onclick={() => {
          const ids = clipContextMenu?.clipIds ?? [];
          clipContextMenu = null;
          onReplaceSelected?.(ids);
        }}
      >
        <EditorIcon name="replace" size={14} />
        <span>{tr('선택 클립 교체 (동일길이)', 'Replace selected clip (same length)', '選択クリップを置換（同じ長さ）')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        data-testid="timeline-duplicate-menu-item"
        title={tr('선택 클립 복제 (Cmd+D)', 'Duplicate selected clip (Cmd+D)', '選択クリップを複製 (Cmd+D)')}
        onclick={() => {
          const ids = clipContextMenu?.clipIds ?? [];
          clipContextMenu = null;
          onDuplicateSelected?.(ids);
        }}
      >
        <EditorIcon name="copy" size={14} />
        <span>{tr('선택 클립 복제', 'Duplicate selected clip', '選択クリップを複製')}</span>
        <span class="tl-menu-shortcut">⌘D</span>
      </button>
    </div>
  {/if}
</section>

<style>
  .timeline-shell {
    display: flex;
    flex-direction: column;
    background: #0e131c;
    border-top: 1px solid #263042;
    min-height: 0;
    overflow: hidden;
  }
  .tl-context-menu {
    position: fixed;
    z-index: 200;
    min-width: 170px;
    background: #1a2233;
    border: 1px solid #3b4c6b;
    border-radius: 8px;
    padding: 4px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
  }
  .tl-context-menu button {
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
  .tl-context-menu button { display: flex; align-items: center; gap: 6px; }
  .tl-menu-shortcut { margin-left: auto; font-size: 10px; color: #8fa0b8; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .tl-context-menu button:hover,
  .tl-context-menu button:focus-visible {
    background: #263145;
    outline: none;
  }
  .tl-context-menu button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .audio-tag {
    background: rgba(56, 189, 248, 0.2);
    color: #7dd3fc;
  }
    .range-rail {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 10px;
    z-index: 6;
    cursor: crosshair;
    background: rgba(148, 163, 184, 0.1);
    border-top: 1px dashed rgba(148, 163, 184, 0.25);
  }
  .range-rail:hover {
    background: rgba(250, 204, 21, 0.22);
  }
  .range-band {
    position: absolute;
    pointer-events: none;
    box-sizing: border-box;
  }
  .range-band.ruler-band {
    top: 0;
    bottom: 0;
    background: rgba(250, 204, 21, 0.16);
    border-left: 2px solid var(--mc-tungsten-amber, #f2a33c);
    border-right: 2px solid var(--mc-tungsten-amber, #f2a33c);
    z-index: 7;
  }
  .range-band.track-band {
    top: 0;
    bottom: 0;
    background: rgba(250, 204, 21, 0.13);
    border-left: 1px solid rgba(250, 204, 21, 0.85);
    border-right: 1px solid rgba(250, 204, 21, 0.85);
    z-index: 1;
  }
  .range-frame-tag {
    position: absolute;
    top: 1px;
    background: #713f12;
    color: var(--mc-tungsten-amber, #f2a33c);
    font-size: 9px;
    padding: 0 3px;
    border-radius: 3px;
    white-space: nowrap;
  }
  .range-frame-tag.start {
    left: 0;
  }
  .range-frame-tag.end {
    right: 0;
  }
  .marquee-box {
    position: absolute;
    z-index: 18;
    pointer-events: none;
    box-sizing: border-box;
    background: rgba(56, 189, 248, 0.16);
    border: 1px solid rgba(56, 189, 248, 0.9);
    box-shadow: 0 0 0 1px rgba(8, 47, 73, 0.35) inset;
  }
  .marquee-tag {
    position: absolute;
    top: 2px;
    left: 3px;
    padding: 0 4px;
    border-radius: 3px;
    background: rgba(8, 47, 73, 0.92);
    color: #bae6fd;
    font-size: 9px;
    white-space: nowrap;
  }
  .tl-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    height: 40px;
    min-height: 40px;
    max-height: 40px;
    box-sizing: border-box;
    padding: 0 10px;
    border-bottom: 1px solid #202a3b;
    gap: 8px;
    overflow: hidden;
  }
  .tool-group {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .tool-divider {
    width: 1px;
    height: 18px;
    background: #2e3a4f;
    flex: none;
  }
  .zoom-cluster {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border: 1px solid #30405a;
    border-radius: 6px;
    background: #131b29;
  }
  .zoom-cluster .zoom-btn {
    border-color: transparent;
    background: transparent;
    min-width: 24px;
    min-height: 22px;
  }
  .zoom-cluster .zoom-btn:hover {
    background: #1f2b3f;
  }
  .zoom-readout {
    min-width: 48px;
    padding: 0 4px;
    text-align: center;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    color: #94a3b8;
    white-space: nowrap;
  }
  .tbtn {
    background: #1c2536;
    color: #cbd5e1;
    border: 1px solid #30405a;
    border-radius: 5px;
    padding: 3px 8px;
    font-size: 11px;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .tbtn.icon-only {
    min-width: 28px;
    min-height: 26px;
    padding: 0;
  }
  .tbtn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .tbtn.active {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .clip-box.dragging {
    outline: 2px solid var(--mc-tungsten-amber, #f2a33c);
    outline-offset: -2px;
    z-index: 20;
  }
  /* Neon §2-2 tool-mode pointer system: select = grab/trim/roll, razor = vertical-line cursor everywhere (p27). */
  .timeline-shell[data-tool-mode='select'] .clip-box {
    cursor: grab;
  }
  .timeline-shell[data-tool-mode='select'] .clip-box.dragging {
    cursor: grabbing;
  }
  .timeline-shell[data-tool-mode='select'] .clip-box .edge-handle {
    cursor: col-resize;
  }
  .timeline-shell[data-tool-mode='select'] .clip-box .roll-handle {
    cursor: ew-resize;
  }
  .timeline-shell[data-tool-mode='select'] .track-lane {
    cursor: default;
  }
  .timeline-shell[data-tool-mode='select'] .ruler-lane {
    cursor: ew-resize;
  }
  .timeline-shell[data-tool-mode='select'] .range-rail {
    cursor: crosshair;
  }
  .timeline-shell[data-tool-mode='razor'] {
    --mc-razor-cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'%3E%3Cpath d='M12 1v22' stroke='%23000000' stroke-width='3'/%3E%3Cpath d='M12 1v22' stroke='%23ffffff' stroke-width='1'/%3E%3C/svg%3E") 12 12, col-resize;
  }
  .timeline-shell[data-tool-mode='razor'] .clip-box,
  .timeline-shell[data-tool-mode='razor'] .clip-box .edge-handle,
  .timeline-shell[data-tool-mode='razor'] .clip-box .roll-handle,
  .timeline-shell[data-tool-mode='razor'] .track-lane,
  .timeline-shell[data-tool-mode='razor'] .ruler-lane,
  .timeline-shell[data-tool-mode='razor'] .range-rail,
  .timeline-shell[data-tool-mode='razor'] .tl-viewport {
    cursor: var(--mc-razor-cursor);
  }
  .mag-confirm {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 6px 12px;
    background: #3b2408;
    border-bottom: 1px solid var(--mc-tungsten-amber, #f2a33c);
    font-size: 12px;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .tl-viewport {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    outline: none;
    display: flex;
    flex-direction: column;
  }
  .timeline-bottom-space {
    flex: 1 1 auto;
    min-height: 32px;
    background: #0b1018;
  }
  .razor-guide-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: #22d3ee;
    box-shadow: 0 0 0 1px rgba(34, 211, 238, 0.22);
    pointer-events: none;
    z-index: 10;
  }
  .razor-guide-tag {
    position: absolute;
    top: 4px;
    left: 3px;
    background: rgba(8, 51, 68, 0.94);
    color: #a5f3fc;
    border: 1px solid rgba(34, 211, 238, 0.7);
    border-radius: 3px;
    padding: 0 4px;
    font-size: 9px;
    font-family: ui-monospace, Menlo, monospace;
    white-space: nowrap;
  }
  .tl-viewport:focus {
    box-shadow: inset 0 0 0 1px var(--mc-tungsten-amber, #f2a33c);
  }
  .tl-viewport:focus-visible {
    outline: 2px solid var(--mc-tungsten-amber, #f2a33c);
    outline-offset: -2px;
    box-shadow: inset 0 0 0 2px var(--mc-tungsten-amber, #f2a33c);
  }
  .tl-row {
    display: flex;
    flex: 0 0 auto;
    border-bottom: 1px solid #1b2433;
    min-height: 44px;
    --track-accent: #475569;
    --track-accent-border: #64748b;
    --track-accent-soft: transparent;
    --track-clip-bg: #1e3a5f;
  }
  .tl-row.track-tone-video {
    --track-accent: var(--mc-track-video, #818cf8);
    --track-accent-border: var(--mc-track-video-border, #6366f1);
    --track-accent-soft: var(--mc-track-video-soft, rgba(99, 102, 241, 0.12));
    --track-clip-bg: var(--mc-track-video-clip, #1c2450);
  }
  .tl-row.track-tone-master {
    --track-accent: var(--mc-track-master, #2dd4bf);
    --track-accent-border: var(--mc-track-master-border, #5eead4);
    --track-accent-soft: var(--mc-track-master-soft, rgba(45, 212, 191, 0.10));
    --track-clip-bg: var(--mc-track-master-clip, #123c3b);
  }
  .tl-row.track-tone-guide {
    --track-accent: var(--mc-track-guide, #c49a5a);
    --track-accent-border: var(--mc-track-guide-border, #a67c3d);
    --track-accent-soft: var(--mc-track-guide-soft, rgba(196, 154, 90, 0.10));
    --track-clip-bg: var(--mc-track-guide-clip, #332a1d);
  }
  .tl-row.track-tone-subtitle {
    --track-accent: #a78bfa;
    --track-accent-border: #a78bfa;
    --track-accent-soft: rgba(167, 139, 250, 0.08);
    --track-clip-bg: #2e2645;
  }
  .tl-row.active-track {
    background: rgba(242, 163, 60, 0.06);
  }
  .tl-row.drop-target {
    background: rgba(242, 163, 60, 0.14);
    box-shadow: inset 0 0 0 1px rgba(242, 163, 60, 0.5);
  }
  .track-header {
    width: 190px;
    flex: 0 0 190px;
    padding: 5px 8px;
    background: #141b27;
    border-right: 1px solid #263145;
    border-left: 3px solid var(--track-accent, #475569);
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    z-index: 5;
    cursor: pointer;
  }
  .tl-row.track-tone-video .track-header,
  .tl-row.track-tone-master .track-header,
  .tl-row.track-tone-guide .track-header {
    background-image: linear-gradient(90deg, var(--track-accent-soft), transparent 72%);
  }
  .tl-row.track-tone-guide .track-header,
  .tl-row.track-tone-guide .track-lane {
    background-color: #17150f;
    background-image: repeating-linear-gradient(
      -45deg,
      var(--mc-track-guide-stripe, rgba(196, 154, 90, 0.17)) 0 5px,
      transparent 5px 10px
    );
  }
  .th-top {
    display: flex;
    justify-content: space-between;
    gap: 4px;
    color: #e2e8f0;
  }
  .th-top strong {
    color: var(--track-accent, #e2e8f0);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub-info {
    font-size: 10px;
    color: #64748b;
  }
  .th-badges {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
  .th-icon-btn {
    width: 24px;
    height: 22px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: #1f293b;
    color: #94a3b8;
    border: 1px solid #334155;
    border-radius: 4px;
    cursor: pointer;
  }
  .th-icon-btn:hover:not(:disabled) {
    background: #263145;
    color: #e2e8f0;
  }
  .th-icon-btn.on {
    background: var(--track-accent-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--track-accent, var(--mc-tungsten-amber, #f2a33c));
    color: var(--track-accent, var(--mc-tungsten-amber, #f2a33c));
  }
  .th-icon-btn.export-toggle.on {
    color: var(--track-accent, #e2e8f0);
  }
  .th-icon-btn.magnetic-toggle.on {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .th-icon-btn.solo-toggle.on {
    background: rgba(250, 204, 21, 0.22);
    border-color: #facc15;
    color: #fde047;
    box-shadow: 0 0 0 1px rgba(250, 204, 21, 0.35);
  }
  .th-icon-btn.mute-toggle.on {
    background: rgba(248, 113, 113, 0.22);
    border-color: #f87171;
    color: #fca5a5;
  }
  .tl-row.track-muted .track-lane,
  .tl-row.track-solo-masked .track-lane {
    opacity: 0.42;
  }
  .tl-row.track-muted .track-header {
    background-color: #171a20;
  }
  .tl-row.track-solo .track-header {
    box-shadow: inset 0 0 0 1px rgba(250, 204, 21, 0.45);
  }
  .th-icon-btn.warn {
    border-color: var(--mc-danger, #ef6b6b);
    color: var(--mc-danger, #ef6b6b);
  }
  .th-icon-btn.guide {
    opacity: 0.62;
    cursor: default;
  }
  .track-lane {
    position: relative;
    flex: 1;
    overflow: visible;
    background: linear-gradient(180deg, var(--track-accent-soft, transparent), transparent 80%);
  }
  .ruler-row {
    min-height: 62px;
    background: #111723;
  }
  .ruler-lane {
    cursor: ew-resize;
    border-bottom: 1px solid #2b3648;
    background-image:
      linear-gradient(to right, rgba(148, 163, 184, 0.32) 1px, transparent 1px),
      linear-gradient(to right, rgba(148, 163, 184, 0.55) 1px, transparent 1px);
    background-repeat: repeat-x;
    background-size: var(--ruler-minor, 12px) 9px, var(--ruler-major, 60px) 100%;
    background-position: var(--ruler-x0, 0px) 100%, var(--ruler-x0, 0px) 0;
  }
  .tick {
    position: absolute;
    top: 2px;
    padding-left: 4px;
    font-size: 9px;
    line-height: 11px;
    color: #94a3b8;
    font-family: ui-monospace, Menlo, monospace;
    pointer-events: none;
  }
  .vis-energy-ribbon {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 0;
    overflow: hidden;
  }
  .vis-energy-bar {
    position: absolute;
    bottom: 0;
    width: 2px;
    background: linear-gradient(to top, rgba(34, 211, 238, 0.95), rgba(168, 85, 247, 0.7));
    opacity: 0.68;
  }
  .vis-beat-tick {
    position: absolute;
    top: 17px;
    width: 1px;
    height: 9px;
    background: rgba(242, 163, 60, 0.95);
    box-shadow: 0 0 0 1px rgba(17, 23, 35, 0.35);
  }
  .section-band {
    position: absolute;
    bottom: 2px;
    height: 14px;
    background: rgba(242, 163, 60, 0.16);
    border: 1px solid rgba(242, 163, 60, 0.45);
    font-size: 9px;
    color: var(--mc-tungsten-amber, #f2a33c);
    padding: 0 4px;
    overflow: hidden;
  }
  .pause-band {
    position: absolute;
    top: 30px;
    height: 12px;
    background: rgba(148, 163, 184, 0.28);
  }
  .marker-pin {
    position: absolute;
    top: 30px;
    transform: translateX(-50%);
    background: transparent;
    border: none;
    cursor: pointer;
    font-size: 12px;
    line-height: 1;
    padding: 0;
  }
  .marker-pin.beat {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .marker-pin.beat.downbeat {
    color: #f2a33c;
    font-size: 14px;
    text-shadow: 0 0 5px rgba(242, 163, 60, 0.55);
  }
  .marker-pin.beat.weak {
    color: #7dd3fc;
    font-size: 10px;
    opacity: 0.92;
  }
  .marker-pin.beat.auto {
    filter: drop-shadow(0 0 2px rgba(125, 211, 252, 0.35));
  }
  .marker-pin.beat.verified {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .beat-legend {
    display: inline-flex;
    gap: 6px;
    font-size: 9px;
    font-style: normal;
    line-height: 1.2;
  }
  .beat-legend em {
    font-style: normal;
  }
  .beat-legend .strong {
    color: #f2a33c;
  }
  .beat-legend .weak {
    color: #7dd3fc;
  }
  .marker-pin.anchor {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .marker-pin.anchor.human {
    color: var(--mc-ok, #57c98a);
  }
  .marker-pin.user {
    color: #f5c518;
    border-color: #f5c518;
    background: rgba(245, 197, 24, 0.12);
  }
  .user-marker-band {
    position: absolute;
    bottom: 2px;
    height: 10px;
    min-width: 4px;
    padding: 0 3px;
    border: 1px solid #f5c518;
    border-radius: 3px;
    background: rgba(245, 197, 24, 0.18);
    color: #f5c518;
    font-size: 9px;
    line-height: 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
    z-index: 2;
  }
  .marker-pin.reversal {
    color: var(--mc-danger, #ef6b6b);
  }
  .clip-box {
    position: absolute;
    top: 4px;
    bottom: 4px;
    background: var(--track-clip-bg, #1e3a5f);
    border: 1px solid var(--track-accent-border, var(--mc-tungsten-amber, #f2a33c));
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
  .clip-box.wedding-hatch {
    background-color: #182235;
    background-image: repeating-linear-gradient(135deg, rgba(125, 145, 174, 0.24) 0 7px, rgba(18, 27, 42, 0.88) 7px 14px);
    border-color: #687a96;
  }
  .wedding-hatch-overlay {
    position: absolute;
    inset: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 3px;
    padding: 4px;
    box-sizing: border-box;
    color: #e1e9f5;
    text-align: center;
    background: repeating-linear-gradient(135deg, rgba(17, 26, 40, 0.58) 0 7px, rgba(37, 49, 69, 0.58) 7px 14px);
    pointer-events: none;
  }
  .wedding-hatch-overlay strong { font-size: 10px; }
  .wedding-hatch-overlay span { padding: 1px 5px; border: 1px solid #687a96; border-radius: 999px; background: #172235; color: #c4d0e0; font-size: 9px; }
  .tl-row.track-tone-guide .clip-box:not(.hard-lock):not(.subtitle-box) {
    background-image: repeating-linear-gradient(
      -45deg,
      var(--mc-track-guide-stripe, rgba(196, 154, 90, 0.17)) 0 6px,
      transparent 6px 12px
    );
  }
  .clip-box.selected {
    box-shadow: 0 0 0 2px var(--mc-tungsten-amber, #f2a33c);
  }
  .clip-box.clip-disabled {
    opacity: 0.4;
    filter: grayscale(0.8);
    border-style: dashed;
  }
  .clip-box.clip-disabled .clip-name {
    text-decoration: line-through;
  }
  .fx-tag {
    font-size: 9px;
    line-height: 1.2;
    padding: 1px 4px;
    border-radius: 3px;
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
    background: rgba(242, 163, 60, 0.12);
    white-space: nowrap;
  }
  .disabled-tag {
    font-size: 9px;
    padding: 0 3px;
    border-radius: 3px;
    flex-shrink: 0;
    background: #334155;
    color: #cbd5e1;
  }
  .clip-box:focus-visible,
  .track-header:focus-visible,
  .ruler-lane:focus-visible {
    outline: 2px solid var(--mc-tungsten-amber, #f2a33c);
    outline-offset: -2px;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
  .clip-box.hard-lock {
    background: #3b1721;
    border: 1px solid var(--mc-danger, #ef6b6b);
    background-image: repeating-linear-gradient(
      -45deg,
      rgba(239, 68, 68, 0.14),
      rgba(239, 68, 68, 0.14) 6px,
      transparent 6px,
      transparent 12px
    );
  }
  .clip-box.ai-guard {
    border-color: var(--mc-tungsten-amber, #f2a33c);
  }
  .subtitle-box {
    background: var(--track-clip-bg, #2e2645);
    border-color: var(--track-accent-border, #a78bfa);
    justify-content: center;
    cursor: pointer;
  }
  .tl-row.track-tone-title {
    background: #161a22;
    border-top: 1px solid rgba(242, 163, 60, 0.22);
  }
  .tl-row.track-tone-title .track-header {
    background: #1b1f29;
    border-right: 1px solid #2e3641;
  }
  .title-track-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 999px;
    background: rgba(242, 163, 60, 0.16);
    border: 1px solid rgba(242, 163, 60, 0.45);
    color: #f2a33c;
    font-size: 9px;
    font-weight: 700;
  }
  .titleplate-box {
    background: rgba(242, 163, 60, 0.16);
    border: 1px solid rgba(242, 163, 60, 0.65);
    color: #ffe2b8;
    justify-content: flex-start;
    cursor: pointer;
    padding: 0 6px;
  }
  .titleplate-box.titleplate-active {
    background: rgba(242, 163, 60, 0.28);
    border-color: #f2a33c;
    color: #fff3df;
  }
  .titleplate-box.titleplate-disabled {
    opacity: 0.55;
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
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .height-ctl {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 10px;
    color: #94a3b8;
  }
  .filmstrip {
    display: flex;
    gap: 1px;
    overflow: hidden;
    border-radius: 3px;
    background: repeating-linear-gradient(45deg, #16233a, #16233a 8px, #1b2c47 8px, #1b2c47 16px);
  }
  .thumb-slot {
    position: relative;
    flex: 0 0 auto;
    height: 100%;
    overflow: hidden;
  }
  .thumb-loading {
    position: absolute;
    inset: 0;
    background: linear-gradient(100deg, #16233a 25%, #273b59 45%, #16233a 65%);
  }
  .thumb-slot img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    pointer-events: none;
    opacity: 0;
  }
  .thumb-slot img.loaded { opacity: 1; }
  .wf-loading {
    background: repeating-linear-gradient(90deg, rgba(242,163,60,0.25) 0 2px, transparent 2px 6px);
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
    background: var(--mc-tungsten-amber, #f2a33c);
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
  .fade-region {
    position: absolute;
    top: 0;
    bottom: 0;
    pointer-events: none;
    z-index: 3;
  }
  .fade-region.in {
    left: 0;
    background: linear-gradient(90deg, rgba(2, 6, 23, 0.86), rgba(2, 6, 23, 0));
    border-left: 2px solid rgba(250, 204, 21, 0.85);
  }
  .fade-region.out {
    right: 0;
    background: linear-gradient(270deg, rgba(2, 6, 23, 0.86), rgba(2, 6, 23, 0));
    border-right: 2px solid rgba(250, 204, 21, 0.85);
  }
  .fade-handle {
    position: absolute;
    top: 1px;
    width: 14px;
    height: 14px;
    z-index: 9;
    cursor: ew-resize;
    background: rgba(15, 23, 42, 0.88);
    border: 1px solid rgba(250, 204, 21, 0.9);
    box-sizing: border-box;
    touch-action: none;
  }
  .fade-handle.left {
    left: 1px;
    border-radius: 2px 2px 10px 2px;
    clip-path: polygon(0 0, 100% 0, 0 100%);
    background: rgba(250, 204, 21, 0.9);
  }
  .fade-handle.right {
    right: 1px;
    border-radius: 2px 2px 2px 10px;
    clip-path: polygon(0 0, 100% 0, 100% 100%);
    background: rgba(250, 204, 21, 0.9);
  }
  .fade-handle:hover,
  .fade-handle.active {
    background: #fde047;
    box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.9);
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
    width: 1px;
    background: #f43f5e;
    pointer-events: none;
    z-index: 8;
  }
  .io-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    border-left: 1px dashed var(--mc-ok, #57c98a);
    pointer-events: none;
    z-index: 6;
  }
  .snap-line {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--mc-tungsten-amber, #f2a33c);
    pointer-events: none;
    z-index: 9;
  }
  .ghost-tag {
    position: absolute;
    top: 4px;
    left: 4px;
    background: #713f12;
    color: var(--mc-tungsten-amber, #f2a33c);
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 4px;
    white-space: nowrap;
  }
  .tl-overlay-legend {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding: 4px 10px;
    background: #111927;
    border-bottom: 1px solid #1f2b3f;
    pointer-events: none;
    user-select: none;
  }
  .ov-pill {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 999px;
    background: #1e293b;
    color: #cbd5e1;
    border: 1px solid #334155;
  }
  .ov-pill.candidate {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .ov-pill.base {
    background: #182232;
    color: #94a3b8;
  }
  .ov-pill.bundle {
    background: #1e1b4b;
    border-color: #6366f1;
    color: #c7d2fe;
  }
  .ov-pill.diff {
    background: #422006;
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .ov-pill.split {
    background: #083344;
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .ov-pill.removed {
    background: #450a0a;
    border-color: var(--mc-danger, #ef6b6b);
    color: #fecaca;
  }
  .ov-pill.pred-ai,
  .ov-pill.ai {
    background: #0c4a6e;
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .ov-pill.hard {
    background: #450a0a;
    border-color: var(--mc-danger, #ef6b6b);
    color: #fecaca;
  }
  .ov-pill.ok {
    background: #052e16;
    border-color: var(--mc-ok, #57c98a);
    color: var(--mc-ok, #57c98a);
  }
  .tl-overlay-lock,
  .tl-overlay-allowed,
  .tl-overlay-bundle,
  .tl-overlay-flash,
  .tl-overlay-diff,
  .tl-overlay-predicted-lock,
  .tl-overlay-split,
  .tl-overlay-dep,
  .tl-overlay-cut-added,
  .tl-overlay-cut-removed {
    position: absolute;
    pointer-events: none;
    user-select: none;
    box-sizing: border-box;
  }
  .tl-overlay-lock {
    top: 1px;
    bottom: 1px;
    z-index: 3;
    border-radius: 4px;
  }
  .tl-overlay-lock.hard {
    border: 1px solid rgba(239, 68, 68, 0.78);
    background: repeating-linear-gradient(
      -45deg,
      rgba(239, 68, 68, 0.12),
      rgba(239, 68, 68, 0.12) 4px,
      transparent 4px,
      transparent 8px
    );
  }
  .tl-overlay-lock.ai {
    border: 1px solid rgba(242, 163, 60, 0.65);
    background: rgba(14, 165, 233, 0.08);
  }
  .tl-overlay-allowed {
    top: 1px;
    bottom: 1px;
    border: 1px dashed rgba(34, 197, 94, 0.75);
    background: rgba(34, 197, 94, 0.05);
    z-index: 2;
  }
  .tl-overlay-bundle {
    top: 2px;
    bottom: 2px;
    border: 1px dashed rgba(129, 140, 248, 0.65);
    background: rgba(99, 102, 241, 0.07);
    z-index: 4;
  }
  .tl-overlay-bundle.selected {
    border: 2px solid rgba(99, 102, 241, 0.9);
    background: rgba(99, 102, 241, 0.14);
  }
  .tl-overlay-bundle.rejected {
    border: 1px dashed rgba(239, 68, 68, 0.7);
    background: rgba(127, 29, 29, 0.14);
  }
  .tl-overlay-diff {
    top: 6px;
    bottom: 6px;
    border: 1px solid rgba(245, 158, 11, 0.85);
    background: repeating-linear-gradient(
      45deg,
      rgba(245, 158, 11, 0.18),
      rgba(245, 158, 11, 0.18) 5px,
      transparent 5px,
      transparent 10px
    );
    z-index: 5;
  }
  .tl-overlay-diff.out-of-range {
    border-color: var(--mc-danger, #ef6b6b);
    background: rgba(239, 68, 68, 0.25);
  }
  .tl-overlay-flash {
    top: 0;
    height: 12px;
    background: rgba(251, 146, 60, 0.5);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    z-index: 6;
  }
  .tl-overlay-predicted-lock {
    bottom: 1px;
    height: 14px;
    border: 1px dashed var(--mc-tungsten-amber, #f2a33c);
    background: rgba(12, 74, 110, 0.65);
    z-index: 6;
  }
  .tl-overlay-split,
  .tl-overlay-cut-added {
    top: 0;
    bottom: 0;
    border-left: 2px dashed #22d3ee;
    z-index: 7;
  }
  .tl-overlay-dep {
    top: 0;
    bottom: 0;
    border-left: 2px dotted #a855f7;
    z-index: 7;
  }
  .tl-overlay-cut-removed {
    top: 0;
    bottom: 0;
    border-left: 2px dashed var(--mc-danger, #ef6b6b);
    z-index: 7;
  }
  .ov-tag {
    display: inline-block;
    font-size: 9px;
    line-height: 1.2;
    padding: 0 4px;
    border-radius: 3px;
    background: rgba(15, 23, 42, 0.82);
    color: #e2e8f0;
    white-space: nowrap;
  }
  .ov-cut-tag {
    position: absolute;
    top: 1px;
    left: 2px;
    font-size: 9px;
    padding: 0 3px;
    border-radius: 3px;
    background: rgba(8, 51, 68, 0.9);
    color: var(--mc-tungsten-amber, #f2a33c);
    white-space: nowrap;
  }
  .ov-cut-tag.removed {
    top: auto;
    bottom: 1px;
    background: rgba(127, 29, 29, 0.9);
    color: #fecaca;
    text-decoration: line-through;
  }
</style>
