<script lang="ts">
  import {
    analyzeBeats,
    checkShortsSubtitle,
    editBeatRecipe,
    fetchAssetPreviewInfo,
    planBeatCuts,
  } from '../../lib/editor/api';
  import { buildAssetPreviewMeta, buildAssetThumbnailUrl } from '../../lib/editor/mediaPreview';
  import { makeTimeRange } from '../../lib/editor/timelineMath';
  import { hasRenderableClips } from '../../lib/editor/renderReadiness';
  import {
    buildAssetDisplayNames,
    buildClipDisplayNames,
    buildTrackDisplayNames,
  } from '../../lib/editor/mediaPreview';
  import ShortsMixPanel from './ShortsMixPanel.svelte';
  import VisualizerPanel from './VisualizerPanel.svelte';
  import UserMarkersPanel from './UserMarkersPanel.svelte';
  import ClipCropPanel from './ClipCropPanel.svelte';
  import EffectsPanel from './EffectsPanel.svelte';
  import AudioEffectsPanel from './AudioEffectsPanel.svelte';
  import EditorIcon from './EditorIcon.svelte';
  import TitlePlateInspector from './TitlePlateInspector.svelte';
  import type { Language } from '../../lib/i18n';
  import { titlePlateStore } from '../../lib/editor/titlePlateStore.svelte';
  import type {
    AssetPreviewInfo,
    BeatAnalysisResp,
    BeatCutPlanDto,
    BeatEditHttpResp,
    EditOutcomeResp,
    JsonBeat,
    JsonProject,
    JsonSubtitle,
    PreRenderStatusDto,
    SubtitleCheckMetrics,
  } from '../../lib/editor/types';
  import { summarizeBeatAnalysis } from '../../modules/beat-edit.mjs';
  import { applyCurrentMvBeatPunchPlan, planMvBeatPunchSelection } from '../../modules/mv-beat-punch.mjs';
  import {
    TEXT_CLIP_FONT_OPTIONS,
    TEXT_CLIP_POSITION_OPTIONS,
    buildUpdateTextClipCommand,
    normalizeTextClipStyle,
    resolveTextClipStyle,
  } from '../../modules/monta-media-tabs-text.mjs';

  interface Props {
    project: JsonProject;
    language?: Language;
    selectedClipIds: string[];
    selectedSubtitleId: string | null;
    selectedBeatId: string | null;
    playheadFrame: number;
    sourceAssetId?: string;
    sourceRangeFrames?: { start: number; end: number } | null;
    preRenderGate: PreRenderStatusDto;
    gateOverride?: { ok: boolean; reasons?: string[] } | null;
    registryEnabled?: boolean;
    onCommand: (cmd: unknown) => void;
    onOutcome?: (resp: EditOutcomeResp) => void;
    onOpenExport?: () => void;
    onReplaceSelected?: () => void;
    onSelectSubtitle?: (subtitleId: string) => void;
    onStatusError?: (msg: string) => void;
    onImeCompositionStart: () => void;
    onImeCompositionEnd: () => void;
    onBeatEditApplied?: (resp: BeatEditHttpResp) => void;
    multiMouseOption?: Record<string, unknown> | null;
    visualizerSettings?: { enabled: boolean; options: Record<string, any> };
    visualizerSequence?: any | null;
    visualizerAnalysisStatus?: 'idle' | 'loading' | 'ready' | 'error';
    visualizerAnalysisText?: string;
    visualizerRenderBusy?: boolean;
    visualizerRenderStatus?: string;
    onVisualizerSettingsChange?: (next: { enabled: boolean; options: Record<string, any> }) => void;
    onVisualizerRender?: () => void;
    userMarkers?: any[];
    totalFrames?: number;
    onUserMarkersChange?: (markers: any[]) => void;
    onSeek?: (frame: number) => void;
  }

  let {
    project,
    language = 'ko',
    selectedClipIds,
    selectedSubtitleId,
    selectedBeatId,
    playheadFrame,
    sourceAssetId = '',
    sourceRangeFrames = null,
    preRenderGate,
    gateOverride = null,
    registryEnabled = true,
    onCommand,
    onOutcome,
    onOpenExport,
    onReplaceSelected,
    onSelectSubtitle,
    onStatusError,
    onImeCompositionStart,
    onImeCompositionEnd,
    onBeatEditApplied = () => {},
    multiMouseOption = null,
    visualizerSettings = { enabled: false, options: {} },
    visualizerSequence = null,
    visualizerAnalysisStatus = 'idle',
    visualizerAnalysisText = '',
    visualizerRenderBusy = false,
    visualizerRenderStatus = '',
    onVisualizerSettingsChange = () => {},
    onVisualizerRender = () => {},
    userMarkers = [],
    totalFrames = 0,
    onUserMarkersChange = () => {},
    onSeek = () => {},
  }: Props = $props();

  const fps = $derived(project.timeline.sequence.fps);

  const primaryClip = $derived(
    project.timeline.clips.find((c) => c.clip_id === selectedClipIds[0]) ?? null
  );
  const primaryClipAsset = $derived(
    primaryClip ? (project.assets.find((a) => a.asset_id === primaryClip.asset_id) ?? null) : null
  );
  const assetDisplayNames = $derived(buildAssetDisplayNames(project.assets));
  const clipDisplayNames = $derived(
    buildClipDisplayNames(project.timeline.clips, project.assets)
  );
  const trackDisplayNames = $derived(buildTrackDisplayNames(project.timeline.tracks));
  const primaryClipDisplayName = $derived(
    primaryClip ? (clipDisplayNames.get(primaryClip.clip_id) ?? '클립') : ''
  );
  const primaryClipTrackDisplayName = $derived(
    primaryClip ? (trackDisplayNames.get(primaryClip.track_id) ?? '트랙') : ''
  );
  const primaryClipAssetDisplayName = $derived(
    primaryClip
      ? (assetDisplayNames.get(primaryClip.asset_id) ?? '연결된 자산')
      : ''
  );
  const sourceAssetDisplayName = $derived(
    sourceAssetId ? (assetDisplayNames.get(sourceAssetId) ?? '선택한 소스') : ''
  );
  const selectedSubtitleDisplayName = $derived.by(() => {
    if (!selectedSubtitle) return '';
    const idx = project.timeline.subtitles.findIndex(
      (s) => s.subtitle_id === selectedSubtitle.subtitle_id
    );
    return `자막 ${idx >= 0 ? idx + 1 : ''}`.trim();
  });
  const selectedBeatDisplayName = $derived.by(() => {
    if (!selectedBeat) return '';
    const idx = project.timeline.markers.beats.findIndex((b) => b.beat_id === selectedBeat.beat_id);
    return `비트 ${idx >= 0 ? idx + 1 : ''}`.trim();
  });

  const activeLocks = $derived(
    primaryClip
      ? project.lock_table.filter(
          (l) =>
            l.scope.clip_ids.includes(primaryClip.clip_id) ||
            (l.scope.track_ids.includes(primaryClip.track_id) &&
              l.scope.tl_range.start.num < primaryClip.tl_range.end.num &&
              l.scope.tl_range.end.num > primaryClip.tl_range.start.num)
        )
      : []
  );

  const sourceAsset = $derived(
    sourceAssetId ? (project.assets.find((a) => a.asset_id === sourceAssetId) ?? null) : null
  );
  let sourcePreviewInfo = $state<AssetPreviewInfo | null>(null);
  let sourcePreviewError = $state<string | null>(null);
  const sourcePreviewKey = $derived(
    sourceAsset ? `${sourceAsset.asset_id}:${sourceAsset.content_sha256}:${sourceAsset.rel_path}` : ''
  );

  $effect(() => {
    const id = sourceAssetId;
    const key = sourcePreviewKey;
    if (!id || !key) {
      sourcePreviewInfo = null;
      sourcePreviewError = null;
      return;
    }
    let cancelled = false;
    sourcePreviewInfo = null;
    sourcePreviewError = null;
    fetchAssetPreviewInfo(id)
      .then((info) => {
        if (!cancelled) sourcePreviewInfo = info;
      })
      .catch((err) => {
        if (!cancelled) {
          sourcePreviewError = err instanceof Error ? err.message : '미리보기 정보 오류';
        }
      });
    return () => {
      cancelled = true;
    };
  });

  const selectedSubtitle: JsonSubtitle | null = $derived(
    project.timeline.subtitles.find((s) => s.subtitle_id === selectedSubtitleId) ??
      project.timeline.subtitles[0] ??
      null
  );

  const selectedBeat: JsonBeat | null = $derived(
    project.timeline.markers.beats.find((b) => b.beat_id === selectedBeatId) ??
      project.timeline.markers.beats[0] ??
      null
  );

  type InspectorTab = 'clip' | 'audio' | 'effects' | 'subtitle' | 'marker';
  const INSPECTOR_TABS: Array<{
    id: InspectorTab;
    label: string;
    labelEn: string;
    labelJa: string;
    icon: 'clip' | 'audio' | 'effects' | 'subtitle' | 'marker';
  }> = [
    { id: 'clip', label: '클립', labelEn: 'Clip', labelJa: 'クリップ', icon: 'clip' },
    { id: 'audio', label: '오디오', labelEn: 'Audio', labelJa: 'オーディオ', icon: 'audio' },
    { id: 'effects', label: '색감·효과', labelEn: 'Color·FX', labelJa: '色・エフェクト', icon: 'effects' },
    { id: 'subtitle', label: '자막', labelEn: 'Subtitles', labelJa: '字幕', icon: 'subtitle' },
    { id: 'marker', label: '마커', labelEn: 'Markers', labelJa: 'マーカー', icon: 'marker' },
  ];
  function inspectorTabLabel(tab: (typeof INSPECTOR_TABS)[number]): string {
    if (language === 'en') return tab.labelEn;
    if (language === 'ja') return tab.labelJa;
    return tab.label;
  }
  let activeTab = $state<InspectorTab>('clip');
  let prevClipId: string | null = null;
  let prevSubtitleId: string | null = null;
  let prevBeatId: string | null = null;

  // 선택 객체별 표시 규칙: 새로 선택된 객체의 탭으로 전환한다.
  $effect(() => {
    const clipId = selectedClipIds[0] ?? null;
    if (clipId && clipId !== prevClipId) activeTab = 'clip';
    prevClipId = clipId;
  });
  $effect(() => {
    if (selectedSubtitleId && selectedSubtitleId !== prevSubtitleId) activeTab = 'subtitle';
    prevSubtitleId = selectedSubtitleId;
  });
  $effect(() => {
    if (selectedBeatId && selectedBeatId !== prevBeatId) activeTab = 'marker';
    prevBeatId = selectedBeatId;
  });
  let prevTitlePlateEditing = false;
  $effect(() => {
    const editing = titlePlateStore.editing;
    if (editing && !prevTitlePlateEditing) activeTab = 'clip';
    prevTitlePlateEditing = editing;
  });

  const primaryClipGainDb = $derived(
    primaryClip ? Math.round((primaryClip.audio_link.gain_milli_db ?? 0) / 100) / 10 : 0
  );

  function applyPrimaryClipGain(rawDb: number) {
    if (!primaryClip) return;
    const db = Math.max(-60, Math.min(24, Number.isFinite(rawDb) ? rawDb : 0));
    const fadeIn =
      primaryClip.transition_in?.kind === 'fade_in'
        ? primaryClip.transition_in.spans_adjacent_frames
        : 0;
    const fadeOut =
      primaryClip.transition_out?.kind === 'fade_out'
        ? primaryClip.transition_out.spans_adjacent_frames
        : 0;
    onCommand({
      SetClipAudioMix: {
        clip_id: primaryClip.clip_id,
        gain_milli_db: Math.round(db * 1000),
        muted: primaryClip.audio_link.muted,
        fade_in_frames: fadeIn,
        fade_out_frames: fadeOut,
      },
    });
  }

  function togglePrimaryClipMuted() {
    if (!primaryClip) return;
    const fadeIn =
      primaryClip.transition_in?.kind === 'fade_in'
        ? primaryClip.transition_in.spans_adjacent_frames
        : 0;
    const fadeOut =
      primaryClip.transition_out?.kind === 'fade_out'
        ? primaryClip.transition_out.spans_adjacent_frames
        : 0;
    onCommand({
      SetClipAudioMix: {
        clip_id: primaryClip.clip_id,
        gain_milli_db: primaryClip.audio_link.gain_milli_db ?? 0,
        muted: !primaryClip.audio_link.muted,
        fade_in_frames: fadeIn,
        fade_out_frames: fadeOut,
      },
    });
  }

  function lockStrengthLabel(strength: string): string {
    if (strength === 'HARD_LOCK') return '하드 잠금';
    if (strength === 'AI_GUARD') return 'AI 보호';
    return strength;
  }

  function syncPolicyLabel(policy: string | null): string {
    if (!policy) return '없음';
    if (policy === 'sync_audio') return '오디오 동기화';
    if (policy === 'sync_visual') return '화면 동기화';
    return policy;
  }

  function lockSummary(lock: (typeof activeLocks)[number]): string {
    return `동기화 ${syncPolicyLabel(lock.constraints.sync_policy)} · 허용 오차 ${lock.constraints.tolerance_frames}프레임`;
  }

  function markerKindLabel(kind: string): string {
    if (kind === 'downbeat_grid') return '박자 그리드';
    if (kind === 'choreo_cue') return '안무 큐';
    if (kind === 'part_boundary') return '파트 경계';
    return kind;
  }

  let subTextDraft = $state('');
  let subStartDraft = $state(0);
  let subEndDraft = $state(30);
  let subFontFamilyDraft = $state('AppleSDGothicNeo');
  let subFontSizeDraft = $state(48);
  let subColorDraft = $state('#ffffff');
  let subPositionDraft = $state('bottom_center');
  let subPresetDraft = $state('subtitle');
  let subCheck = $state<SubtitleCheckMetrics | null>(null);
  let beatFrameDraft = $state(0);
  let beatKindDraft = $state<'downbeat_grid' | 'choreo_cue' | 'part_boundary'>('choreo_cue');
  let beatCutIntentDraft = $state(true);
  let beatDownbeatDraft = $state<boolean | null>(null);

  // Beat auto-edit panel state (analysis, markers, energy-aware beat-sync cuts).
  const audioAssets = $derived(
    project.assets.filter((a) => a.media_kind === 'audio' || a.embedded_audio_present)
  );
  const defaultAudioAssetId = $derived(
    audioAssets.find((a) => a.role === 'master_audio')?.asset_id ??
      audioAssets.find((a) => a.media_kind === 'audio')?.asset_id ??
      audioAssets[0]?.asset_id ??
      ''
  );
  let beatAssetId = $state('');
  let beatAnalysis = $state<BeatAnalysisResp | null>(null);
  let beatPlan = $state<BeatCutPlanDto | null>(null);
  let beatBusy = $state(false);
  let beatError = $state<string | null>(null);
  let beatStatus = $state('');
  let beatEnergyStrength = $state(60);
  let beatSyncEnabled = $state(true);
  let mvPunchIntensity = $state(55);
  let mvPunchFrequency = $state(50);
  let mvPunchAdaptive = $state(true);
  let mvPunchPlan = $state<any | null>(null);

  $effect(() => {
    const fallback = defaultAudioAssetId;
    if (!beatAssetId || !audioAssets.some((a) => a.asset_id === beatAssetId)) {
      beatAssetId = fallback;
    }
  });

  $effect(() => {
    if (selectedSubtitle) {
      subTextDraft = selectedSubtitle.text;
      subStartDraft = selectedSubtitle.tl_range.start.num;
      subEndDraft = selectedSubtitle.tl_range.end.num;
      const style = resolveTextClipStyle(selectedSubtitle);
      subPresetDraft = style.preset;
      subFontFamilyDraft = style.font_family;
      subFontSizeDraft = style.font_size_px;
      subColorDraft = style.color;
      subPositionDraft = style.position;
    }
  });

  $effect(() => {
    if (selectedBeat) {
      beatFrameDraft = selectedBeat.time.num;
      beatKindDraft = selectedBeat.kind;
      beatCutIntentDraft = selectedBeat.cut_intent;
      beatDownbeatDraft = selectedBeat.is_downbeat;
    }
  });

  function beatStrengthLabel(beat: JsonBeat): string {
    if (beat.is_downbeat === true) return '강박';
    if (beat.is_downbeat === false) return '약박';
    return '미지정';
  }

  function beatPlanOptions() {
    return {
      beat_sync: beatSyncEnabled,
      energy_strength: beatEnergyStrength / 100,
      min_clip_sec: 0.5,
      max_clip_sec: 6,
      base_clip_sec: 3.25,
      max_cuts: 500,
    };
  }

  function beatAssetPayload() {
    return beatAssetId ? { asset_id: beatAssetId } : {};
  }

  async function runBeatAnalyze() {
    beatBusy = true;
    beatError = null;
    beatStatus = '비트 분석 중...';
    try {
      const resp = await analyzeBeats({ ...beatAssetPayload() });
      beatAnalysis = resp.analysis;
      beatPlan = null;
      const sum = summarizeBeatAnalysis(resp.analysis);
      beatStatus = sum.text;
    } catch (err) {
      beatError = err instanceof Error ? err.message : '비트 분석 실패';
      beatStatus = beatError;
    } finally {
      beatBusy = false;
    }
  }

  function beatMultiMouseParam() {
    return multiMouseOption ? { multi_mouse: multiMouseOption } : {};
  }

  async function runBeatApplyMarkers() {
    beatBusy = true;
    beatError = null;
    beatStatus = '비트 마커 자동 배치 중...';
    try {
      const resp = await editBeatRecipe({
        ...beatAssetPayload(),
        plan_options: beatPlanOptions(),
        ...beatMultiMouseParam(),
        operations: [
          { op: 'analyze' },
          { op: 'apply_markers', replace_auto: true },
        ],
      });
      beatAnalysis = resp.analysis;
      beatPlan = resp.plan;
      onBeatEditApplied(resp);
      const sum = summarizeBeatAnalysis(resp.analysis);
      beatStatus = `비트 마커 ${resp.markers_added}개 자동 배치 (교체 ${resp.markers_removed}개) · ${sum.text}`;
    } catch (err) {
      beatError = err instanceof Error ? err.message : '비트 마커 배치 실패';
      beatStatus = beatError;
    } finally {
      beatBusy = false;
    }
  }

  async function runBeatPlanPreview() {
    beatBusy = true;
    beatError = null;
    beatStatus = '비트 동기화 컷 계획 계산 중...';
    try {
      const resp = await planBeatCuts({
        ...beatAssetPayload(),
        plan_options: beatPlanOptions(),
      });
      beatAnalysis = resp.analysis;
      beatPlan = resp.plan;
      beatStatus = `컷 계획 ${resp.plan.total_cuts}개 · 평균 ${resp.plan.avg_cut_sec.toFixed(2)}s (${resp.plan.min_cut_sec.toFixed(2)}~${resp.plan.max_cut_sec.toFixed(2)}s) · 에너지 강도 ${Math.round(resp.plan.energy_strength * 100)}%`;
    } catch (err) {
      beatError = err instanceof Error ? err.message : '컷 계획 실패';
      beatStatus = beatError;
    } finally {
      beatBusy = false;
    }
  }

  async function runBeatApplyCuts() {
    beatBusy = true;
    beatError = null;
    beatStatus = '비트 동기화 컷 적용 중...';
    try {
      const operations = [
        { op: 'analyze' },
        ...(beatSyncEnabled ? [{ op: 'apply_markers', replace_auto: true }] : []),
        { op: 'plan' },
        { op: 'apply_cuts' },
      ];
      const resp = await editBeatRecipe({
        ...beatAssetPayload(),
        plan_options: beatPlanOptions(),
        ...beatMultiMouseParam(),
        operations,
      });
      beatAnalysis = resp.analysis;
      beatPlan = resp.plan;
      onBeatEditApplied(resp);
      const cuts = resp.plan?.total_cuts ?? 0;
      beatStatus = `비트 동기화 컷 ${cuts}개 적용 · 마커 ${resp.markers_added}개 · 클립 분할 ${resp.new_clip_ids.length}개`;
    } catch (err) {
      beatError = err instanceof Error ? err.message : '비트 동기화 컷 적용 실패';
      beatStatus = beatError;
    } finally {
      beatBusy = false;
    }
  }

  function resolveMvPunchPlan() {
    const clips = project.timeline.clips.filter((clip) => selectedClipIds.includes(clip.clip_id));
    if (!clips.length) throw new Error('비트 펀치 적용 클립을 먼저 선택하세요.');
    const frameOf = (time: { num: number; timebase: number; rate_den: number }) =>
      Math.round((time.num * time.rate_den * fps.num) / (time.timebase * fps.den));
    const beats: any[] = project.timeline.markers.beats.map((beat) => ({
      beat_id: beat.beat_id, frame: frameOf(beat.time), is_downbeat: beat.is_downbeat, energy: 0.5,
    }));
    return planMvBeatPunchSelection({
      clips: clips.map((clip) => ({ clip, clipStartFrame: frameOf(clip.tl_range.start), clipEndFrame: frameOf(clip.tl_range.end) })),
      beats,
      energyCurve: (beatAnalysis?.energy_curve?.map((point) => ({ frame: point.frame, energy: point.energy })) ?? []) as any[],
      fps: fps.num / fps.den,
      intensity: mvPunchIntensity / 100, frequency: mvPunchFrequency / 100, energyAdaptive: mvPunchAdaptive,
    });
  }

  function previewMvPunchPlan() {
    try {
      mvPunchPlan = resolveMvPunchPlan();
      beatError = null;
      beatStatus = `비트 펀치 계획 ${mvPunchPlan.reduce((n: number, x: any) => n + x.plan.events.length, 0)}회 · 선택 클립 ${mvPunchPlan.length}개`;
    } catch (err) {
      beatError = err instanceof Error ? err.message : '비트 펀치 계획 실패';
      beatStatus = beatError;
    }
  }

  function applyMvPunchPlan() {
    try {
      const resolved = applyCurrentMvBeatPunchPlan(resolveMvPunchPlan, onCommand);
      mvPunchPlan = resolved;
      beatError = null;
      beatStatus = `비파괴 비트 펀치 적용 완료 · ${resolved.reduce((n: number, x: any) => n + x.plan.events.length, 0)}회`;
    } catch (err) {
      beatError = err instanceof Error ? err.message : '비트 펀치 적용 실패';
      beatStatus = beatError;
    }
  }

  const beatPlanHighCount = $derived(
    beatPlan ? beatPlan.cuts.filter((c) => c.reason === 'energy_high').length : 0
  );
  const beatPlanLowCount = $derived(
    beatPlan ? beatPlan.cuts.filter((c) => c.reason === 'energy_low').length : 0
  );

  function applyHardLock() {
    if (!primaryClip) return;
    const lockId = `lck_manual_${primaryClip.clip_id}_${Date.now().toString(36)}`;
    onCommand({
      LockHard: {
        origin_case: 'DEV-U07A-MANUAL',
        lock: {
          lock_id: lockId,
          lock_code: 'LOCK-04',
          lock_type: 'BOUNDARY_MANUAL',
          strength: 'HARD_LOCK',
          scope: {
            track_ids: [primaryClip.track_id],
            clip_ids: [primaryClip.clip_id],
            tl_range: primaryClip.tl_range,
            edge_times: [primaryClip.tl_range.start, primaryClip.tl_range.end],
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
          created_at_rev: project.current_rev,
          created_by: 'human',
          reason: '수동 인스펙터 하드 잠금 지정',
        },
      },
    });
  }

  function applyAiGuard() {
    if (!primaryClip) return;
    const lockId = `lck_aig_${primaryClip.clip_id}_${Date.now().toString(36)}`;
    onCommand({
      SetAiGuard: {
        origin_case: 'DEV-U07A-MANUAL',
        lock: {
          lock_id: lockId,
          lock_code: 'LOCK-03',
          lock_type: 'VISUAL_SELECTION',
          strength: 'AI_GUARD',
          scope: {
            track_ids: [primaryClip.track_id],
            clip_ids: [primaryClip.clip_id],
            tl_range: primaryClip.tl_range,
            edge_times: [],
          },
          constraints: {
            sync_policy: null,
            anchor_ids: [],
            tolerance_frames: 0,
            allow_speed_change: false,
            allow_ripple_shift: true,
            guard_adjacent_transition: true,
            guard_audio_overlap: false,
            guard_speed_ramp: false,
            preserve_clip_id: false,
          },
          created_at_rev: project.current_rev,
          created_by: 'human',
          reason: '수동 인스펙터 AI 보호 설정',
        },
      },
    });
  }

  function unlockHard(lockId: string) {
    onCommand({ UnlockHard: { lock_id: lockId } });
  }

  function currentSubtitleStyle() {
    const base = selectedSubtitle ? resolveTextClipStyle(selectedSubtitle) : {};
    return normalizeTextClipStyle({
      ...base,
      preset: subPresetDraft,
      font_family: subFontFamilyDraft,
      font_size_px: subFontSizeDraft,
      color: subColorDraft,
      position: subPositionDraft,
    });
  }

  function saveSubtitle() {
    if (!selectedSubtitle) return;
    onCommand(
      buildUpdateTextClipCommand({
        subtitleId: selectedSubtitle.subtitle_id,
        text: subTextDraft,
        startFrame: subStartDraft,
        endFrame: Math.max(subStartDraft + 1, subEndDraft),
        fps,
        style: currentSubtitleStyle(),
      })
    );
  }

  function handleSubtitleTextareaKeydown(ev: KeyboardEvent) {
    if (ev.isComposing || ev.keyCode === 229) return;
    if (!(ev.metaKey || ev.ctrlKey) || ev.altKey || ev.shiftKey) return;
    if (ev.code !== 'Enter' && ev.code !== 'NumpadEnter' && ev.key !== 'Enter') return;
    ev.preventDefault();
    ev.stopPropagation();
    saveSubtitle();
  }

  function addSubtitleAtPlayhead() {
    const subTrack = project.timeline.tracks.find((t) => t.kind === 'subtitle');
    if (!subTrack) return;
    const maxEnd = Math.max(1, project.timeline.sequence.target_duration.num);
    const startF = Math.max(0, Math.min(maxEnd - 1, playheadFrame));
    const endF = Math.min(maxEnd, startF + Math.max(1, Math.round((fps.num / Math.max(1, fps.den)) * 3)));
    onCommand({
      AddSubtitle: {
        subtitle: {
          subtitle_id: `sub_man_${Date.now().toString(36)}`,
          track_id: subTrack.track_id,
          tl_range: makeTimeRange(startF, Math.max(startF + 1, endF), fps),
          text: subTextDraft.trim() || '새 한글 자막',
          language: 'ko',
          font_sha256: null,
          style: currentSubtitleStyle(),
        },
      },
    });
  }

  function deleteSelectedSubtitle() {
    if (!selectedSubtitle) return;
    onCommand({
      DeleteSubtitle: {
        subtitle_id: selectedSubtitle.subtitle_id,
      },
    });
  }

  async function inspectSubtitleLayout() {
    try {
      subCheck = await checkShortsSubtitle({
        text: subTextDraft,
        width: project.timeline.sequence.width,
        height: project.timeline.sequence.height,
      });
    } catch (err) {
      onStatusError?.(err instanceof Error ? err.message : '자막 검사 실패');
    }
  }

  function saveBeatMove() {
    if (!selectedBeat) return;
    onCommand({
      UpsertBeatMarker: {
        beat: {
          ...selectedBeat,
          kind: beatKindDraft,
          cut_intent: beatCutIntentDraft,
          is_downbeat: beatDownbeatDraft,
          human_verified: true,
          source: 'manual',
          time: { num: Math.max(0, beatFrameDraft), timebase: fps.num, rate_den: fps.den },
        },
      },
    });
  }

  function deleteBeat() {
    if (!selectedBeat) return;
    onCommand({ DeleteBeatMarker: { beat_id: selectedBeat.beat_id } });
  }

  function addBeatAtPlayhead() {
    onCommand({
      UpsertBeatMarker: {
        beat: {
          beat_id: `bm_man_${Date.now().toString(36)}`,
          kind: 'choreo_cue',
          time: { num: playheadFrame, timebase: fps.num, rate_den: fps.den },
          bar_index: null,
          beat_in_bar: null,
          is_downbeat: null,
          cut_intent: true,
          source: 'manual',
          human_verified: true,
        },
      },
    });
  }
  const effectiveGateOk = $derived(gateOverride ? gateOverride.ok : preRenderGate.ok);
</script>

<aside class="panel inspector" data-testid="inspector-panel">
  <header class="panel-header">
    <h3>인스펙터</h3>
    {#if !hasRenderableClips(project)}
      <span class="gate-badge empty" data-testid="pre-render-gate" data-gate-state="EMPTY">
        클립 없음
      </span>
    {:else}
      <span
        class="gate-badge"
        class:ok={effectiveGateOk}
        data-testid="pre-render-gate"
        data-gate-state={effectiveGateOk ? 'PASS' : 'BLOCKED'}
        data-gate-source={gateOverride ? 'wedding-w4' : 'pre-render'}
        title={gateOverride && !gateOverride.ok ? (gateOverride.reasons ?? []).join(' · ') : undefined}
      >
        {effectiveGateOk ? '출력 준비됨' : (gateOverride && !gateOverride.ok ? `출력 차단 · ${gateOverride.reasons?.length ?? 0}건` : '출력 차단')}
      </span>
    {/if}
  </header>

  {#if gateOverride && !gateOverride.ok && (gateOverride.reasons?.length ?? 0) > 0}
    <div class="gate-alert" data-testid="pre-render-gate-reasons">
      <strong>웨딩 W4 출력 차단 사유:</strong>
      {#each (gateOverride.reasons ?? []).slice(0, 3) as reason, i (i)}
        <div>• {reason}</div>
      {/each}
    </div>
  {:else if !preRenderGate.ok && preRenderGate.diagnostics.length > 0}
    <div class="gate-alert">
      <strong>사전 렌더 게이트 진단:</strong>
      {#each preRenderGate.diagnostics.slice(0, 3) as d, i (i)}
        <div>• {d.diagnostic.primary_code}</div>
      {/each}
    </div>
  {/if}

  <div class="inspector-tabs" role="tablist" aria-label="인스펙터 탭" data-testid="inspector-tabs">
    {#each INSPECTOR_TABS as tab (tab.id)}
      <button
        type="button"
        role="tab"
        id={`inspector-tab-${tab.id}`}
        aria-controls={`inspector-panel-${tab.id}`}
        aria-selected={activeTab === tab.id}
        class="inspector-tab"
        class:active={activeTab === tab.id}
        data-testid={`inspector-tab-${tab.id}`}
        onclick={() => (activeTab = tab.id)}
      >
        <EditorIcon name={tab.icon} size={14} />
        <span>{inspectorTabLabel(tab)}</span>
      </button>
    {/each}
  </div>

  <div class="inspector-tab-body" data-testid="inspector-tab-body" data-active-tab={activeTab}>
    {#if activeTab === 'clip'}
      <div
        class="tab-panel"
        role="tabpanel"
        id="inspector-panel-clip"
        aria-labelledby="inspector-tab-clip"
        data-testid="inspector-panel-clip"
      >
        {#if titlePlateStore.editing}
          <TitlePlateInspector {language} />
        {/if}
        <section class="card">
          <h4>선택 클립</h4>
          {#if primaryClip}
            <div class="kv"><span>클립</span><code>{primaryClipDisplayName}</code></div>
            <div class="kv"><span>트랙 / 자산</span><code>{primaryClipTrackDisplayName} / {primaryClipAssetDisplayName}</code></div>
            <div class="kv"><span>타임라인 범위</span><code>{primaryClip.tl_range.start.num}–{primaryClip.tl_range.end.num}프레임</code></div>
            <div class="kv">
              <span>내장 오디오</span>
              <span
                class="audio-state"
                data-testid="inspector-audio-state"
                data-muted={primaryClip.audio_link.muted}
              >
                <EditorIcon name={primaryClip.audio_link.muted ? 'mute' : 'volume'} size={13} />
                {primaryClip.audio_link.muted ? '음소거' : '소리 켜짐'}
              </span>
            </div>
            <div class="audio-mix-row" data-testid="inspector-audio-volume">
              <label for="inspector-audio-volume-input">볼륨</label>
              <input
                type="range"
                min="-60"
                max="24"
                step="0.5"
                value={primaryClipGainDb}
                data-testid="inspector-audio-volume-slider"
                aria-label="클립 볼륨 슬라이더"
                onchange={(e) => applyPrimaryClipGain(Number((e.currentTarget as HTMLInputElement).value))}
              />
              <input
                id="inspector-audio-volume-input"
                type="number"
                min="-60"
                max="24"
                step="0.5"
                value={primaryClipGainDb}
                data-testid="inspector-audio-volume-input"
                aria-label="클립 볼륨 dB"
                onchange={(e) => applyPrimaryClipGain(Number((e.currentTarget as HTMLInputElement).value))}
              />
              <span class="audio-db-unit">dB</span>
              <button
                type="button"
                class="btn audio-mute-btn"
                data-testid="inspector-audio-mute-btn"
                aria-pressed={primaryClip.audio_link.muted}
                onclick={togglePrimaryClipMuted}
              >
                <EditorIcon name={primaryClip.audio_link.muted ? 'volume' : 'mute'} size={13} />
                {primaryClip.audio_link.muted ? '소리 켜기' : '음소거'}
              </button>
            </div>
            {#if activeLocks.some((l) => l.strength === 'HARD_LOCK')}
              <div class="lock-warning" data-testid="inspector-lock-warning" role="status">
                <EditorIcon name="lock" size={13} />
                <span>
                  이 클립은 하드 잠금으로 보호 중입니다. 교체·트림을 시도하면 엔진이 거절 진단을
                  표시하고 상태는 바뀌지 않습니다. 해제는 아래 해제 버튼으로만 합니다.
                </span>
              </div>
            {/if}

            <div class="btn-row">
              <button
                type="button"
                class="btn danger"
                data-testid="inspector-hard-lock-btn"
                onclick={applyHardLock}
              >
                <EditorIcon name="lock" size={13} />
                하드 잠금 설정
              </button>
              <button
                type="button"
                class="btn guard"
                data-testid="inspector-ai-guard-btn"
                onclick={applyAiGuard}
              >
                <EditorIcon name="shield" size={13} />
                AI 보호 설정
              </button>
            </div>

            {#if activeLocks.length > 0}
              <div class="locks-list">
                {#each activeLocks as lk (lk.lock_id)}
                  <div
                    class="lock-item"
                    class:hard={lk.strength === 'HARD_LOCK'}
                    data-lock-strength={lk.strength}
                    data-lock-id={lk.lock_id}
                  >
                    <div class="lock-main">
                      <span class="lock-badge" class:hard={lk.strength === 'HARD_LOCK'}>
                        <EditorIcon name={lk.strength === 'HARD_LOCK' ? 'lock' : 'shield'} size={13} />
                        {lockStrengthLabel(lk.strength)}
                      </span>
                      <span class="lock-sub">{lockSummary(lk)}</span>
                    </div>
                    {#if lk.strength === 'HARD_LOCK'}
                      <button type="button" class="btn" onclick={() => unlockHard(lk.lock_id)}>해제</button>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          {:else}
            <div class="empty">타임라인에서 클립을 선택하세요.</div>
          {/if}
          {#if primaryClip && sourceAssetId}
            <div class="source-card" data-testid="inspector-source-summary">
              <div class="source-card-head">
                <img
                  class="source-thumb"
                  src={sourcePreviewInfo?.thumbnail_url ??
                    buildAssetThumbnailUrl(sourceAssetId, sourceAsset?.content_sha256.slice(0, 12))}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
                <div class="source-card-body">
                  <div class="source-line">
                    <span>교체 소스</span>
                    <code>{sourceAssetDisplayName}</code>
                    <span class="source-range">
                      {sourceRangeFrames
                        ? `${sourceRangeFrames.start}–${sourceRangeFrames.end}f`
                        : '전체'}
                    </span>
                  </div>
                  {#if sourcePreviewInfo}
                    <div class="source-meta" data-testid="inspector-source-preview-info">
                      {buildAssetPreviewMeta(sourcePreviewInfo).duration} ·
                      {buildAssetPreviewMeta(sourcePreviewInfo).resolution} ·
                      {buildAssetPreviewMeta(sourcePreviewInfo).audio}
                    </div>
                  {:else if sourcePreviewError}
                    <div class="source-meta error">소스 정보 없음</div>
                  {:else}
                    <div class="source-meta">소스 정보 불러오는 중…</div>
                  {/if}
                  {#if sourceAsset}
                    <div class="source-kind">{sourceAsset.media_kind} · {sourceAsset.role}</div>
                  {/if}
                </div>
                <button
                  type="button"
                  class="btn primary source-replace-btn"
                  data-testid="inspector-replace-btn"
                  title="선택 클립 교체 (동일길이)"
                  onclick={() => onReplaceSelected?.()}
                >
                  교체
                </button>
              </div>
            </div>
          {/if}
        </section>

        {#if primaryClip && primaryClipAsset && primaryClipAsset.media_kind === 'video'}
          <ClipCropPanel
            clip={primaryClip}
            sequenceWidth={project.timeline.sequence.width}
            sequenceHeight={project.timeline.sequence.height}
            {onCommand}
          />
        {/if}

        {#if project.timeline.sequence.kind === 'shorts'}
          <ShortsMixPanel
            {project}
            {selectedClipIds}
            onOutcome={(resp) => onOutcome?.(resp)}
            onError={(msg) => onStatusError?.(msg)}
            {onOpenExport}
          />
        {/if}
      </div>
    {:else if activeTab === 'audio'}
      <div
        class="tab-panel"
        role="tabpanel"
        id="inspector-panel-audio"
        aria-labelledby="inspector-tab-audio"
        data-testid="inspector-panel-audio"
      >
        <AudioEffectsPanel clip={primaryClip} {fps} {playheadFrame} {onCommand} />
      </div>
    {:else if activeTab === 'effects'}
      <div
        class="tab-panel"
        role="tabpanel"
        id="inspector-panel-effects"
        aria-labelledby="inspector-tab-effects"
        data-testid="inspector-panel-effects"
      >
        <EffectsPanel clip={primaryClip} {fps} {onCommand} {project} {selectedClipIds} {registryEnabled} {language} />
      </div>
    {:else if activeTab === 'subtitle'}
      <div
        class="tab-panel"
        role="tabpanel"
        id="inspector-panel-subtitle"
        aria-labelledby="inspector-tab-subtitle"
        data-testid="inspector-panel-subtitle"
      >
        <section class="card">
          <div class="row-head">
            <h4>자막</h4>
            <button type="button" class="btn" onclick={addSubtitleAtPlayhead}>+ 새 자막</button>
          </div>
          {#if project.timeline.subtitles.length > 0}
            <div class="subtitle-list" data-testid="subtitle-list">
              {#each project.timeline.subtitles as sub (sub.subtitle_id)}
                <button
                  type="button"
                  class="btn subtitle-item"
                  class:active={selectedSubtitle?.subtitle_id === sub.subtitle_id}
                  onclick={() => onSelectSubtitle?.(sub.subtitle_id)}
                >
                  {sub.tl_range.start.num}f · {sub.text.slice(0, 18)}
                </button>
              {/each}
            </div>
          {/if}
          {#if project.timeline.sequence.kind === 'shorts'}
            <div class="empty">세로 화면 자막은 최대 3줄, 좌우 6%·상단 12%·하단 82% Safe Area 안에 둡니다. 적용 전 아래 검사로 확인하세요.</div>
          {/if}
          {#if selectedSubtitle}
            <div class="kv"><span>자막</span><code>{selectedSubtitleDisplayName}</code></div>
            <div class="io-grid">
              <label>시작(프레임) <input type="number" bind:value={subStartDraft} min="0" /></label>
              <label>끝(프레임) <input type="number" bind:value={subEndDraft} min="1" /></label>
            </div>
            <textarea
              rows="3"
              class="sub-textarea"
              bind:value={subTextDraft}
              data-testid="text-clip-textarea"
              oncompositionstart={onImeCompositionStart}
              oncompositionend={onImeCompositionEnd}
              onkeydown={handleSubtitleTextareaKeydown}
              placeholder="한글 자막 입력 (Cmd/Ctrl+Enter 확정 / Esc 블러)"
            ></textarea>
            <div class="text-style-grid" data-testid="text-clip-style-controls">
              <label>
                폰트
                <select bind:value={subFontFamilyDraft} data-testid="text-clip-font-select">
                  {#each TEXT_CLIP_FONT_OPTIONS as font (font.id)}
                    <option value={font.id}>{font.label}</option>
                  {/each}
                </select>
              </label>
              <label>
                크기(px)
                <input
                  type="number"
                  min="8"
                  max="400"
                  bind:value={subFontSizeDraft}
                  data-testid="text-clip-size-input"
                />
              </label>
              <label>
                색상
                <input
                  type="color"
                  bind:value={subColorDraft}
                  data-testid="text-clip-color-input"
                />
              </label>
              <label>
                위치
                <select bind:value={subPositionDraft} data-testid="text-clip-position-select">
                  {#each TEXT_CLIP_POSITION_OPTIONS as pos (pos.id)}
                    <option value={pos.id}>{pos.label}</option>
                  {/each}
                </select>
              </label>
            </div>
            <div class="btn-row">
              <button type="button" class="btn primary" data-testid="text-clip-apply-btn" onclick={saveSubtitle}>자막 적용</button>
              <button type="button" class="btn" onclick={inspectSubtitleLayout}>줄수/Safe Area 검사</button>
              <button type="button" class="btn danger" onclick={deleteSelectedSubtitle}>삭제</button>
            </div>
            {#if subCheck}
              {@const subBlocked = subCheck.clipped || subCheck.out_of_safe_area || subCheck.line_count > 3 || subCheck.missing_glyph_count > 0}
              <div class="lock-item" class:hard={subBlocked}>
                <div>
                  <strong>{subCheck.line_count}줄</strong> · {subCheck.box_w}×{subCheck.box_h}px
                  {#if subBlocked}
                    <div class="lock-sub">
                      차단 사유: 줄 수 {subCheck.line_count} · 잘림 {subCheck.clipped ? '예' : '아니오'} · 안전 영역 이탈 {subCheck.out_of_safe_area ? '예' : '아니오'} · 누락 글자 {subCheck.missing_glyph_count}
                    </div>
                  {:else}
                    <div class="lock-sub">Safe Area PASS ({subCheck.font_id})</div>
                  {/if}
                </div>
              </div>
            {/if}
          {:else}
            <div class="empty">프로젝트에 자막 항목이 없습니다. 상단 [+ 새 자막]으로 추가하세요.</div>
          {/if}
        </section>
      </div>
    {:else}
      <div
        class="tab-panel"
        role="tabpanel"
        id="inspector-panel-marker"
        aria-labelledby="inspector-tab-marker"
        data-testid="inspector-panel-marker"
      >
        <section class="card">
          <div class="row-head">
            <h4>마커</h4>
            <button type="button" class="btn" onclick={addBeatAtPlayhead}>+ 현재 헤드 마커</button>
          </div>
          <div class="beat-edit-panel" data-testid="beat-edit-panel">
            <div class="row-head">
              <h4>비트 자동 편집</h4>
              <span class="beat-pill" data-testid="beat-marker-count">{project.timeline.markers.beats.length} 마커</span>
            </div>
            <label class="beat-field">
              분석 오디오
              <select bind:value={beatAssetId} data-testid="beat-asset-select" disabled={beatBusy}>
                {#each audioAssets as asset (asset.asset_id)}
                  <option value={asset.asset_id}>{assetDisplayNames.get(asset.asset_id) ?? '미디어'} · {asset.role}</option>
                {/each}
              </select>
            </label>
            <div class="btn-row beat-actions">
              <button type="button" class="btn" disabled={beatBusy || !beatAssetId} onclick={runBeatAnalyze} data-testid="beat-analyze-btn">
                비트 분석
              </button>
              <button type="button" class="btn primary" disabled={beatBusy || !beatAssetId} onclick={runBeatApplyMarkers} data-testid="beat-apply-markers-btn">
                비트 마커 자동 배치
              </button>
            </div>
            <label class="chk-row">
              <input type="checkbox" bind:checked={beatSyncEnabled} data-testid="beat-sync-toggle" />
              컷 전환을 비트에 맞춤 (비트 동기화 AI 편집)
            </label>
            <label class="beat-field">
              에너지 강도 <strong>{beatEnergyStrength}%</strong>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                bind:value={beatEnergyStrength}
                data-testid="beat-energy-strength"
                disabled={beatBusy}
              />
              <span class="beat-hint">높은 구간은 짧게, 낮은 구간은 길게 컷 조절</span>
            </label>
            <div class="btn-row beat-actions">
              <button type="button" class="btn" disabled={beatBusy || !beatAssetId} onclick={runBeatPlanPreview} data-testid="beat-plan-btn">
                컷 계획 미리보기
              </button>
              <button type="button" class="btn primary" disabled={beatBusy || !beatAssetId} onclick={runBeatApplyCuts} data-testid="beat-apply-cuts-btn">
                비트 동기화 컷 적용
              </button>
            </div>
            <section class="mv-punch" data-testid="mv-beat-punch">
              <div class="row-head"><h4>MV 연출 스킬 · 비트 펀치</h4><span class="beat-pill">비파괴</span></div>
              <p class="beat-hint">선택한 클립에 강한 비트 순간 확대 후 복귀를 넣습니다. 원본 컷과 오디오 위치는 유지됩니다.</p>
              <label class="beat-field">강도 <strong>{mvPunchIntensity}%</strong>
                <input type="range" min="0" max="100" step="5" bind:value={mvPunchIntensity} data-testid="mv-punch-intensity" />
              </label>
              <label class="beat-field">빈도 <strong>{mvPunchFrequency}%</strong>
                <input type="range" min="0" max="100" step="5" bind:value={mvPunchFrequency} data-testid="mv-punch-frequency" />
              </label>
              <label class="chk-row"><input type="checkbox" bind:checked={mvPunchAdaptive} data-testid="mv-punch-adaptive" /> 곡 에너지에 따라 강도 조절</label>
              <div class="btn-row beat-actions">
                <button type="button" class="btn" onclick={previewMvPunchPlan} data-testid="mv-punch-plan">적용 계획 계산</button>
                <button type="button" class="btn primary" disabled={!selectedClipIds.length} onclick={applyMvPunchPlan} data-testid="mv-punch-apply">선택 클립에 적용</button>
              </div>
              {#if mvPunchPlan}
                <div class="beat-summary" data-testid="mv-punch-plan-summary">
                  {#each mvPunchPlan as item (item.clip.clip_id)}
                  <div><code>{clipDisplayNames.get(item.clip.clip_id) ?? '클립'}</code> · {item.plan.events.length}회 · {item.plan.events.map((event: any) => `${event.timelineFrame}f (${event.peakScale.toFixed(3)}×)`).join(', ') || '적용 대상 비트 없음'}</div>
                  {/each}
                </div>
              {/if}
            </section>
            {#if beatAnalysis}
              <div class="beat-summary" data-testid="beat-analysis-summary">
                <div><strong>{beatAnalysis.bpm.toFixed(2)} BPM</strong> · 신뢰도 {(beatAnalysis.bpm_confidence * 100).toFixed(0)}%</div>
                <div>비트 {beatAnalysis.beat_count}개 · <span class="strong-beat">강박 {beatAnalysis.downbeat_count}</span> / <span class="weak-beat">약박 {beatAnalysis.weak_count}</span></div>
                <div>처리 {beatAnalysis.total_ms.toFixed(1)}ms (디코드 {beatAnalysis.decode_ms.toFixed(1)}ms + 분석 {beatAnalysis.analysis_ms.toFixed(1)}ms)</div>
                <div class="energy-curve" data-testid="beat-energy-curve" aria-label="구간 에너지 곡선">
                  {#each beatAnalysis.energy_curve as point (`ec:${point.frame}`)}
                    <span
                      class="energy-bar"
                      class:high={point.energy > 0.66}
                      class:low={point.energy < 0.33}
                      style={`height:${Math.max(2, Math.round(point.energy * 26))}px`}
                      title={`${point.time_sec.toFixed(1)}s · 에너지 ${(point.energy * 100).toFixed(0)}%`}
                    ></span>
                  {/each}
                </div>
              </div>
            {/if}
            {#if beatPlan}
              <div class="beat-summary" data-testid="beat-plan-summary">
                <div><strong>컷 {beatPlan.total_cuts}개</strong> · 평균 {beatPlan.avg_cut_sec.toFixed(2)}s ({beatPlan.min_cut_sec.toFixed(2)}~{beatPlan.max_cut_sec.toFixed(2)}s)</div>
                <div>고에너지 짧은 컷 {beatPlanHighCount} · 저에너지 긴 컷 {beatPlanLowCount} · 강도 {Math.round(beatPlan.energy_strength * 100)}%</div>
              </div>
            {/if}
            {#if beatStatus}
              <div class="beat-status" class:error={Boolean(beatError)} data-testid="beat-edit-status">{beatStatus}</div>
            {/if}
          </div>

          <VisualizerPanel
            settings={visualizerSettings}
            sequence={visualizerSequence}
            analysisStatus={visualizerAnalysisStatus}
            analysisText={visualizerAnalysisText}
            renderBusy={visualizerRenderBusy}
            renderStatus={visualizerRenderStatus}
            onSettingsChange={onVisualizerSettingsChange}
            onRender={onVisualizerRender}
          />

          <UserMarkersPanel
            markers={userMarkers}
            {playheadFrame}
            {totalFrames}
            fps={fps.num / Math.max(1, fps.den)}
            onMarkersChange={onUserMarkersChange}
            {onSeek}
          />

          {#if selectedBeat}
            <div class="kv"><span>마커</span><code>{selectedBeatDisplayName}</code></div>
            <div class="kv"><span>강약</span><strong data-testid="beat-strength-label">{beatStrengthLabel(selectedBeat)}</strong></div>
            <div class="io-grid">
              <label>프레임 <input type="number" bind:value={beatFrameDraft} min="0" /></label>
              <label>
                유형
                <select bind:value={beatKindDraft}>
                  <option value="downbeat_grid">{markerKindLabel('downbeat_grid')}</option>
                  <option value="choreo_cue">{markerKindLabel('choreo_cue')}</option>
                  <option value="part_boundary">{markerKindLabel('part_boundary')}</option>
                </select>
              </label>
            </div>
            <label class="chk-row">
              <input type="checkbox" bind:checked={beatCutIntentDraft} /> 컷 기준으로 사용
            </label>
            <label class="chk-row">
              <input
                type="checkbox"
                checked={beatDownbeatDraft === true}
                onchange={(e) => {
                  beatDownbeatDraft = (e.currentTarget as HTMLInputElement).checked;
                }}
                data-testid="beat-downbeat-checkbox"
              /> 강박으로 표시
            </label>
            <div class="btn-row">
              <button type="button" class="btn" onclick={saveBeatMove}>마커 저장/이동</button>
              <button type="button" class="btn danger" onclick={deleteBeat}>마커 삭제</button>
            </div>
          {/if}

          {#if project.timeline.markers.vocal_sync_anchors.length > 0}
            <div class="anchors-list">
              {#each project.timeline.markers.vocal_sync_anchors as anchor, anchorIndex (anchor.anchor_id)}
                <div class="anchor-item">
                  <span>보컬 앵커 {anchorIndex + 1} @ {anchor.song_time.num}프레임 ({anchor.verified_by === 'human' ? '사람 검증됨' : '검증 필요'})</span>
                  {#if anchor.verified_by !== 'human'}
                    <button
                      type="button"
                      class="btn"
                      onclick={() => onCommand({ VerifyVocalAnchor: { anchor_id: anchor.anchor_id } })}
                    >
                      사람 검증
                    </button>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
        </section>
      </div>
    {/if}
  </div>
</aside>

<style>
  .inspector {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 14px 10px 10px;
    background: #141923;
    border-left: 1px solid #263042;
    overflow: hidden;
    min-height: 0;
  }
  .panel-header,
  .inspector-tabs {
    flex: none;
  }
  .inspector-tabs {
    display: flex;
    align-items: stretch;
    gap: 1px;
    height: 32px;
    padding: 2px;
    background: #0d121c;
    border: 1px solid #253145;
    border-radius: 7px;
    box-sizing: border-box;
  }
  .inspector-tab {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 1 1 auto;
    gap: 3px;
    min-width: max-content;
    height: 26px;
    padding: 0 3px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: #94a3b8;
    font-size: 10px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
  }
  .inspector-tab :global(svg) {
    display: none;
  }
  .inspector-tab span {
    overflow: visible;
    text-overflow: clip;
  }
  .inspector-tab:hover {
    color: #e2e8f0;
    background: #182234;
  }
  .inspector-tab.active {
    color: var(--mc-tungsten-amber, #f2a33c);
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
  }
  .inspector-tab-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    scrollbar-gutter: stable;
    padding-right: 2px;
  }
  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 100%;
  }
  .panel-header,
  .row-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }
  .panel-header h3 {
    margin: 0;
    font-size: 13px;
    color: #e2e8f0;
  }
  .gate-badge {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: #450a0a;
    color: #fecaca;
    border: 1px solid var(--mc-danger, #ef6b6b);
  }
  .gate-badge.ok {
    background: #052e16;
    color: var(--mc-ok, #57c98a);
    border-color: var(--mc-ok, #57c98a);
  }
  .gate-badge.empty {
    background: #1e293b;
    color: #94a3b8;
    border-color: #334155;
  }
  .gate-alert {
    background: #2f1418;
    border: 1px solid var(--mc-danger, #ef6b6b);
    border-radius: 6px;
    padding: 6px 8px;
    font-size: 11px;
    color: #fecaca;
  }
  .card {
    background: #101520;
    border: 1px solid #253145;
    border-radius: 7px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 11px;
  }
  .card h4 {
    margin: 0;
    font-size: 12px;
    color: #cbd5e1;
  }
  .kv {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    color: #94a3b8;
  }
  .kv code {
    color: #e2e8f0;
    overflow-wrap: anywhere;
  }
  .source-card {
    margin-top: 2px;
    padding: 6px;
    border: 1px solid #253145;
    border-radius: 6px;
    background: #0d1420;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .source-card-head {
    display: flex;
    gap: 6px;
    align-items: center;
    min-width: 0;
  }
  .source-thumb {
    width: 48px;
    height: 30px;
    flex: 0 0 48px;
    object-fit: cover;
    border-radius: 4px;
    border: 1px solid #2a364b;
    background: #0b1018;
  }
  .source-card-body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .source-line {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    color: #94a3b8;
    font-size: 10.5px;
  }
  .source-line code {
    color: #e2e8f0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .source-range {
    margin-left: auto;
    color: var(--mc-tungsten-amber, #f2a33c);
    font-size: 10px;
    white-space: nowrap;
  }
  .source-meta,
  .source-kind {
    color: #94a3b8;
    font-size: 10px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .source-meta.error {
    color: #fca5a5;
  }
  .source-kind {
    color: #64748b;
  }
  .source-replace-btn {
    flex: 0 0 auto;
    padding: 4px 7px;
    font-size: 10.5px;
  }
  .btn-row {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    background: #222e42;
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
  .btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .btn.danger {
    background: #7f1d1d;
    border-color: var(--mc-danger, #ef6b6b);
  }
  .btn.guard {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border-color: var(--mc-tungsten-amber, #f2a33c);
  }
  .lock-warning {
    display: flex;
    align-items: flex-start;
    gap: 5px;
    font-size: 11px;
    line-height: 1.5;
    color: #fca5a5;
    border: 1px solid #7f1d1d;
    border-radius: 6px;
    padding: 6px 8px;
    margin: 6px 0;
  }
  .audio-state {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: #e2e8f0;
  }
  .audio-mix-row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 6px 0 8px;
    flex-wrap: wrap;
  }
  .audio-mix-row input[type='range'] {
    flex: 1 1 90px;
    min-width: 70px;
  }
  .audio-mix-row input[type='number'] {
    width: 58px;
  }
  .audio-db-unit {
    font-size: 11px;
    color: #94a3b8;
  }
  .audio-mute-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .lock-main {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .lock-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    font-weight: 700;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .lock-badge.hard {
    color: var(--mc-danger, #ef6b6b);
  }
  .locks-list,
  .anchors-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .lock-item,
  .anchor-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    padding: 5px;
    border-radius: 5px;
    background: #182234;
    border: 1px solid #2b3c5a;
  }
  .lock-item.hard {
    border-color: var(--mc-danger, #ef6b6b);
    background: #29151a;
  }
  .lock-sub {
    color: #94a3b8;
    font-size: 10px;
  }
  .io-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }
  .io-grid label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: #94a3b8;
  }
  .io-grid input,
  .io-grid select,
  .sub-textarea {
    background: #0b0f17;
    color: #e2e8f0;
    border: 1px solid #2f3d56;
    border-radius: 5px;
    padding: 4px 6px;
    font-size: 11px;
  }
  .chk-row {
    display: flex;
    align-items: center;
    gap: 6px;
    color: #cbd5e1;
  }
  .empty {
    color: #64748b;
  }
  .text-style-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
    margin-top: 6px;
  }
  .text-style-grid label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    color: #94a3b8;
  }
  .text-style-grid input,
  .text-style-grid select {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
  }
  .text-style-grid input[type='color'] {
    height: 26px;
    padding: 1px;
    background: #0d1118;
    border: 1px solid #2e3b52;
    border-radius: 5px;
  }
  .subtitle-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 140px;
    overflow-y: auto;
  }
  .subtitle-item {
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .subtitle-item.active {
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  @media (max-width: 1600px) {
    .inspector-tab :global(svg) {
      display: none;
    }
  }
  @media (max-width: 1100px) {
    .inspector {
      gap: 6px;
      padding: 7px 8px;
    }
    .inspector-tabs {
      height: 30px;
      gap: 1px;
      padding: 1px;
    }
    .inspector-tab {
      height: 24px;
      padding: 0 1px;
      font-size: 9px;
    }
    .inspector-tab :global(svg) {
      display: none;
    }
    .card {
      padding: 6px;
      gap: 4px;
    }
  }

  .beat-edit-panel {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid #263042;
    display: grid;
    gap: 8px;
  }
  .beat-edit-panel .row-head {
    margin-bottom: 0;
  }
  .beat-pill {
    font-size: 10px;
    color: #9fb0c7;
    background: #0d121c;
    border: 1px solid #253145;
    border-radius: 999px;
    padding: 2px 8px;
  }
  .beat-field {
    display: grid;
    gap: 4px;
    font-size: 11px;
    color: #b6c2d4;
  }
  .beat-field select,
  .beat-field input[type='range'] {
    width: 100%;
  }
  .beat-hint {
    font-size: 10px;
    color: #7f8da3;
  }
  .beat-actions {
    flex-wrap: wrap;
  }
  .beat-summary {
    display: grid;
    gap: 4px;
    padding: 8px;
    background: #0d121c;
    border: 1px solid #253145;
    border-radius: 6px;
    font-size: 11px;
    color: #c8d3e2;
  }
  .strong-beat {
    color: #f2a33c;
    font-weight: 700;
  }
  .weak-beat {
    color: #7dd3fc;
  }
  .energy-curve {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 28px;
    padding-top: 2px;
  }
  .energy-bar {
    flex: 1 1 0;
    min-width: 2px;
    background: #4b6a88;
    border-radius: 1px;
  }
  .energy-bar.high {
    background: #f2a33c;
  }
  .energy-bar.low {
    background: #3b82a0;
  }
  .beat-status {
    font-size: 10px;
    color: #8fd3a8;
    word-break: break-word;
  }
  .beat-status.error {
    color: #ef6b6b;
  }
</style>
