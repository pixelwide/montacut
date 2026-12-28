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
    assetRoleLabel,
    buildAssetDisplayNames,
    buildClipDisplayNames,
    buildTrackDisplayNames,
    mediaKindLabel,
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

  const tr = (ko: string, en: string, ja: string) =>
    language === 'ja' ? ja : language === 'en' ? en : ko;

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
    primaryClip ? (clipDisplayNames.get(primaryClip.clip_id) ?? tr('클립', 'Clip', 'クリップ')) : ''
  );
  const primaryClipTrackDisplayName = $derived(
    primaryClip ? (trackDisplayNames.get(primaryClip.track_id) ?? tr('트랙', 'Track', 'トラック')) : ''
  );
  const primaryClipAssetDisplayName = $derived(
    primaryClip
      ? (assetDisplayNames.get(primaryClip.asset_id) ?? tr('연결된 자산', 'Linked asset', 'リンク済みアセット'))
      : ''
  );
  const sourceAssetDisplayName = $derived(
    sourceAssetId ? (assetDisplayNames.get(sourceAssetId) ?? tr('선택한 소스', 'Selected source', '選択したソース')) : ''
  );
  const selectedSubtitleDisplayName = $derived.by(() => {
    if (!selectedSubtitle) return '';
    const idx = project.timeline.subtitles.findIndex(
      (s) => s.subtitle_id === selectedSubtitle.subtitle_id
    );
    return tr(`자막 ${idx >= 0 ? idx + 1 : ''}`, `Subtitle ${idx >= 0 ? idx + 1 : ''}`, `字幕 ${idx >= 0 ? idx + 1 : ''}`).trim();
  });
  const selectedBeatDisplayName = $derived.by(() => {
    if (!selectedBeat) return '';
    const idx = project.timeline.markers.beats.findIndex((b) => b.beat_id === selectedBeat.beat_id);
    return tr(`비트 ${idx >= 0 ? idx + 1 : ''}`, `Beat ${idx >= 0 ? idx + 1 : ''}`, `ビート ${idx >= 0 ? idx + 1 : ''}`).trim();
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
          sourcePreviewError = err instanceof Error ? err.message : tr('미리보기 정보 오류', 'Preview info error', 'プレビュー情報エラー');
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
    if (strength === 'HARD_LOCK') return tr('하드 잠금', 'Hard lock', 'ハードロック');
    if (strength === 'AI_GUARD') return tr('AI 보호', 'AI guard', 'AIガード');
    return strength;
  }

  function syncPolicyLabel(policy: string | null): string {
    if (!policy) return tr('없음', 'None', 'なし');
    if (policy === 'sync_audio') return tr('오디오 동기화', 'Audio sync', 'オーディオ同期');
    if (policy === 'sync_visual') return tr('화면 동기화', 'Visual sync', '画面同期');
    return policy;
  }

  function lockSummary(lock: (typeof activeLocks)[number]): string {
    return tr(`동기화 ${syncPolicyLabel(lock.constraints.sync_policy)} · 허용 오차 ${lock.constraints.tolerance_frames}프레임`, `Sync ${syncPolicyLabel(lock.constraints.sync_policy)} · tolerance ${lock.constraints.tolerance_frames} frames`, `同期 ${syncPolicyLabel(lock.constraints.sync_policy)} · 許容誤差 ${lock.constraints.tolerance_frames}フレーム`);
  }

  function markerKindLabel(kind: string): string {
    if (kind === 'downbeat_grid') return tr('박자 그리드', 'Beat grid', '拍グリッド');
    if (kind === 'choreo_cue') return tr('안무 큐', 'Choreo cue', '振付キュー');
    if (kind === 'part_boundary') return tr('파트 경계', 'Part boundary', 'パート境界');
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
    if (beat.is_downbeat === true) return tr('강박', 'Downbeat', '強拍');
    if (beat.is_downbeat === false) return tr('약박', 'Weak beat', '弱拍');
    return tr('미지정', 'Unspecified', '未指定');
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
    beatStatus = tr('비트 분석 중...', 'Analyzing beats...', 'ビート解析中...');
    try {
      const resp = await analyzeBeats({ ...beatAssetPayload() });
      beatAnalysis = resp.analysis;
      beatPlan = null;
      const sum = summarizeBeatAnalysis(resp.analysis);
      beatStatus = sum.text;
    } catch (err) {
      beatError = err instanceof Error ? err.message : tr('비트 분석 실패', 'Beat analysis failed', 'ビート解析に失敗');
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
    beatStatus = tr('비트 마커 자동 배치 중...', 'Placing beat markers...', 'ビートマーカーを自動配置中...');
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
      beatStatus = tr(`비트 마커 ${resp.markers_added}개 자동 배치 (교체 ${resp.markers_removed}개) · ${sum.text}`, `${resp.markers_added} beat markers placed (${resp.markers_removed} replaced) · ${sum.text}`, `ビートマーカー${resp.markers_added}個を自動配置（${resp.markers_removed}個を置換）· ${sum.text}`);
    } catch (err) {
      beatError = err instanceof Error ? err.message : tr('비트 마커 배치 실패', 'Failed to place beat markers', 'ビートマーカー配置に失敗');
      beatStatus = beatError;
    } finally {
      beatBusy = false;
    }
  }

  async function runBeatPlanPreview() {
    beatBusy = true;
    beatError = null;
    beatStatus = tr('비트 동기화 컷 계획 계산 중...', 'Calculating beat-sync cut plan...', 'ビート同期カット計画を計算中...');
    try {
      const resp = await planBeatCuts({
        ...beatAssetPayload(),
        plan_options: beatPlanOptions(),
      });
      beatAnalysis = resp.analysis;
      beatPlan = resp.plan;
      beatStatus = tr(`컷 계획 ${resp.plan.total_cuts}개 · 평균 ${resp.plan.avg_cut_sec.toFixed(2)}s (${resp.plan.min_cut_sec.toFixed(2)}~${resp.plan.max_cut_sec.toFixed(2)}s) · 에너지 강도 ${Math.round(resp.plan.energy_strength * 100)}%`, `Cut plan: ${resp.plan.total_cuts} cuts · avg ${resp.plan.avg_cut_sec.toFixed(2)}s (${resp.plan.min_cut_sec.toFixed(2)}~${resp.plan.max_cut_sec.toFixed(2)}s) · energy strength ${Math.round(resp.plan.energy_strength * 100)}%`, `カット計画${resp.plan.total_cuts}個 · 平均${resp.plan.avg_cut_sec.toFixed(2)}s (${resp.plan.min_cut_sec.toFixed(2)}~${resp.plan.max_cut_sec.toFixed(2)}s) · エネルギー強度${Math.round(resp.plan.energy_strength * 100)}%`);
    } catch (err) {
      beatError = err instanceof Error ? err.message : tr('컷 계획 실패', 'Cut plan failed', 'カット計画に失敗');
      beatStatus = beatError;
    } finally {
      beatBusy = false;
    }
  }

  async function runBeatApplyCuts() {
    beatBusy = true;
    beatError = null;
    beatStatus = tr('비트 동기화 컷 적용 중...', 'Applying beat-sync cuts...', 'ビート同期カットを適用中...');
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
      beatStatus = tr(`비트 동기화 컷 ${cuts}개 적용 · 마커 ${resp.markers_added}개 · 클립 분할 ${resp.new_clip_ids.length}개`, `Applied ${cuts} beat-sync cuts · ${resp.markers_added} markers · ${resp.new_clip_ids.length} clip splits`, `ビート同期カット${cuts}個を適用 · マーカー${resp.markers_added}個 · クリップ分割${resp.new_clip_ids.length}個`);
    } catch (err) {
      beatError = err instanceof Error ? err.message : tr('비트 동기화 컷 적용 실패', 'Failed to apply beat-sync cuts', 'ビート同期カットの適用に失敗');
      beatStatus = beatError;
    } finally {
      beatBusy = false;
    }
  }

  function resolveMvPunchPlan() {
    const clips = project.timeline.clips.filter((clip) => selectedClipIds.includes(clip.clip_id));
    if (!clips.length) throw new Error(tr('비트 펀치 적용 클립을 먼저 선택하세요.', 'Select clips for Beat Punch first.', 'ビートパンチを適用するクリップを先に選択してください。'));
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
      beatStatus = tr(`비트 펀치 계획 ${mvPunchPlan.reduce((n: number, x: any) => n + x.plan.events.length, 0)}회 · 선택 클립 ${mvPunchPlan.length}개`, `Beat Punch plan: ${mvPunchPlan.reduce((n: number, x: any) => n + x.plan.events.length, 0)} hits · ${mvPunchPlan.length} clips selected`, `ビートパンチ計画${mvPunchPlan.reduce((n: number, x: any) => n + x.plan.events.length, 0)}回 · 選択クリップ${mvPunchPlan.length}個`);
    } catch (err) {
      beatError = err instanceof Error ? err.message : tr('비트 펀치 계획 실패', 'Beat Punch plan failed', 'ビートパンチ計画に失敗');
      beatStatus = beatError;
    }
  }

  function applyMvPunchPlan() {
    try {
      const resolved = applyCurrentMvBeatPunchPlan(resolveMvPunchPlan, onCommand);
      mvPunchPlan = resolved;
      beatError = null;
      beatStatus = tr(`비파괴 비트 펀치 적용 완료 · ${resolved.reduce((n: number, x: any) => n + x.plan.events.length, 0)}회`, `Non-destructive Beat Punch applied · ${resolved.reduce((n: number, x: any) => n + x.plan.events.length, 0)} hits`, `非破壊ビートパンチ適用完了 · ${resolved.reduce((n: number, x: any) => n + x.plan.events.length, 0)}回`);
    } catch (err) {
      beatError = err instanceof Error ? err.message : tr('비트 펀치 적용 실패', 'Failed to apply Beat Punch', 'ビートパンチの適用に失敗');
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
      onStatusError?.(err instanceof Error ? err.message : tr('자막 검사 실패', 'Subtitle check failed', '字幕チェックに失敗'));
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
    <h3>{tr('인스펙터', 'Inspector', 'インスペクター')}</h3>
    {#if !hasRenderableClips(project)}
      <span class="gate-badge empty" data-testid="pre-render-gate" data-gate-state="EMPTY">
        {tr('클립 없음', 'No clips', 'クリップなし')}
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
        {effectiveGateOk ? tr('출력 준비됨', 'Ready to export', '出力準備完了') : (gateOverride && !gateOverride.ok ? tr(`출력 차단 · ${gateOverride.reasons?.length ?? 0}건`, `Export blocked · ${gateOverride.reasons?.length ?? 0} issue(s)`, `出力ブロック · ${gateOverride.reasons?.length ?? 0}件`) : tr('출력 차단', 'Export blocked', '出力ブロック'))}
      </span>
    {/if}
  </header>

  {#if gateOverride && !gateOverride.ok && (gateOverride.reasons?.length ?? 0) > 0}
    <div class="gate-alert" data-testid="pre-render-gate-reasons">
      <strong>{tr('웨딩 W4 출력 차단 사유:', 'Wedding W4 export blockers:', 'ウェディングW4出力ブロック理由：')}</strong>
      {#each (gateOverride.reasons ?? []).slice(0, 3) as reason, i (i)}
        <div>• {reason}</div>
      {/each}
    </div>
  {:else if !preRenderGate.ok && preRenderGate.diagnostics.length > 0}
    <div class="gate-alert">
      <strong>{tr('사전 렌더 게이트 진단:', 'Pre-render gate diagnostics:', '事前レンダーゲート診断：')}</strong>
      {#each preRenderGate.diagnostics.slice(0, 3) as d, i (i)}
        <div>• {d.diagnostic.primary_code}</div>
      {/each}
    </div>
  {/if}

  <div class="inspector-tabs" role="tablist" aria-label={tr('인스펙터 탭', 'Inspector tabs', 'インスペクタータブ')} data-testid="inspector-tabs">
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
          <h4>{tr('선택 클립', 'Selected clip', '選択クリップ')}</h4>
          {#if primaryClip}
            <div class="kv"><span>{tr('클립', 'Clip', 'クリップ')}</span><code>{primaryClipDisplayName}</code></div>
            <div class="kv"><span>{tr('트랙 / 자산', 'Track / Asset', 'トラック / アセット')}</span><code>{primaryClipTrackDisplayName} / {primaryClipAssetDisplayName}</code></div>
            <div class="kv"><span>{tr('타임라인 범위', 'Timeline range', 'タイムライン範囲')}</span><code>{primaryClip.tl_range.start.num}–{primaryClip.tl_range.end.num}{tr('프레임', ' frames', 'フレーム')}</code></div>
            <div class="kv">
              <span>{tr('내장 오디오', 'Embedded audio', '内蔵オーディオ')}</span>
              <span
                class="audio-state"
                data-testid="inspector-audio-state"
                data-muted={primaryClip.audio_link.muted}
              >
                <EditorIcon name={primaryClip.audio_link.muted ? 'mute' : 'volume'} size={13} />
                {primaryClip.audio_link.muted ? tr('음소거', 'Muted', 'ミュート中') : tr('소리 켜짐', 'Audio on', '音声オン')}
              </span>
            </div>
            <div class="audio-mix-row" data-testid="inspector-audio-volume">
              <label for="inspector-audio-volume-input">{tr('볼륨', 'Volume', '音量')}</label>
              <input
                type="range"
                min="-60"
                max="24"
                step="0.5"
                value={primaryClipGainDb}
                data-testid="inspector-audio-volume-slider"
                aria-label={tr('클립 볼륨 슬라이더', 'Clip volume slider', 'クリップ音量スライダー')}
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
                aria-label={tr('클립 볼륨 dB', 'Clip volume (dB)', 'クリップ音量（dB）')}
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
                {primaryClip.audio_link.muted ? tr('소리 켜기', 'Unmute', 'ミュート解除') : tr('음소거', 'Mute', 'ミュート')}
              </button>
            </div>
            {#if activeLocks.some((l) => l.strength === 'HARD_LOCK')}
              <div class="lock-warning" data-testid="inspector-lock-warning" role="status">
                <EditorIcon name="lock" size={13} />
                <span>
                  {tr('이 클립은 하드 잠금으로 보호 중입니다. 교체·트림을 시도하면 엔진이 거절 진단을 표시하고 상태는 바뀌지 않습니다. 해제는 아래 해제 버튼으로만 합니다.', 'This clip is protected by a hard lock. Replace/trim attempts are rejected by the engine with a diagnostic and nothing changes. Use the Unlock button below to release it.', 'このクリップはハードロックで保護されています。置換・トリムを試みるとエンジンが拒否診断を表示し、状態は変わりません。解除は下の解除ボタンでのみ行えます。')}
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
                {tr('하드 잠금 설정', 'Set hard lock', 'ハードロックを設定')}
              </button>
              <button
                type="button"
                class="btn guard"
                data-testid="inspector-ai-guard-btn"
                onclick={applyAiGuard}
              >
                <EditorIcon name="shield" size={13} />
                {tr('AI 보호 설정', 'Set AI guard', 'AIガードを設定')}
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
                      <button type="button" class="btn" onclick={() => unlockHard(lk.lock_id)}>{tr('해제', 'Unlock', '解除')}</button>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          {:else}
            <div class="empty">{tr('타임라인에서 클립을 선택하세요.', 'Select a clip on the timeline.', 'タイムラインでクリップを選択してください。')}</div>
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
                    <span>{tr('교체 소스', 'Replacement source', '置換ソース')}</span>
                    <code>{sourceAssetDisplayName}</code>
                    <span class="source-range">
                      {sourceRangeFrames
                        ? `${sourceRangeFrames.start}–${sourceRangeFrames.end}f`
                        : tr('전체', 'Full', '全体')}
                    </span>
                  </div>
                  {#if sourcePreviewInfo}
                    <div class="source-meta" data-testid="inspector-source-preview-info">
                      {buildAssetPreviewMeta(sourcePreviewInfo).duration} ·
                      {buildAssetPreviewMeta(sourcePreviewInfo).resolution} ·
                      {buildAssetPreviewMeta(sourcePreviewInfo).audio}
                    </div>
                  {:else if sourcePreviewError}
                    <div class="source-meta error">{tr('소스 정보 없음', 'No source info', 'ソース情報なし')}</div>
                  {:else}
                    <div class="source-meta">{tr('소스 정보 불러오는 중…', 'Loading source info…', 'ソース情報を読み込み中…')}</div>
                  {/if}
                  {#if sourceAsset}
                    <div class="source-kind">{mediaKindLabel(sourceAsset.media_kind, language)} · {assetRoleLabel(sourceAsset.role, language)}</div>
                  {/if}
                </div>
                <button
                  type="button"
                  class="btn primary source-replace-btn"
                  data-testid="inspector-replace-btn"
                  title={tr('선택 클립 교체 (동일길이)', 'Replace selected clip (same length)', '選択クリップを置換（同じ長さ）')}
                  onclick={() => onReplaceSelected?.()}
                >
                  {tr('교체', 'Replace', '置換')}
                </button>
              </div>
            </div>
          {/if}
        </section>

        {#if primaryClip && primaryClipAsset && primaryClipAsset.media_kind === 'video'}
          <ClipCropPanel
            {language}
            clip={primaryClip}
            sequenceWidth={project.timeline.sequence.width}
            sequenceHeight={project.timeline.sequence.height}
            {onCommand}
          />
        {/if}

        {#if project.timeline.sequence.kind === 'shorts'}
          <ShortsMixPanel
            {language}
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
        <AudioEffectsPanel {language} clip={primaryClip} {fps} {playheadFrame} {onCommand} />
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
            <h4>{tr('자막', 'Subtitles', '字幕')}</h4>
            <button type="button" class="btn" onclick={addSubtitleAtPlayhead}>{tr('+ 새 자막', '+ New subtitle', '+ 新規字幕')}</button>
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
            <div class="empty">{tr('세로 화면 자막은 최대 3줄, 좌우 6%·상단 12%·하단 82% Safe Area 안에 둡니다. 적용 전 아래 검사로 확인하세요.', 'Keep vertical-video subtitles within 3 lines and the Safe Area (6% sides, 12% top, 82% bottom). Run the check below before applying.', '縦画面の字幕は最大3行、左右6%・上12%・下82%のSafe Area内に収めてください。適用前に下のチェックで確認してください。')}</div>
          {/if}
          {#if selectedSubtitle}
            <div class="kv"><span>{tr('자막', 'Subtitle', '字幕')}</span><code>{selectedSubtitleDisplayName}</code></div>
            <div class="io-grid">
              <label>{tr('시작(프레임)', 'Start (frame)', '開始（フレーム）')} <input type="number" bind:value={subStartDraft} min="0" /></label>
              <label>{tr('끝(프레임)', 'End (frame)', '終了（フレーム）')} <input type="number" bind:value={subEndDraft} min="1" /></label>
            </div>
            <textarea
              rows="3"
              class="sub-textarea"
              bind:value={subTextDraft}
              data-testid="text-clip-textarea"
              oncompositionstart={onImeCompositionStart}
              oncompositionend={onImeCompositionEnd}
              onkeydown={handleSubtitleTextareaKeydown}
              placeholder={tr('한글 자막 입력 (Cmd/Ctrl+Enter 확정 / Esc 블러)', 'Enter subtitle text (Cmd/Ctrl+Enter to apply / Esc to blur)', '字幕テキストを入力（Cmd/Ctrl+Enterで確定 / Escでフォーカス解除）')}
            ></textarea>
            <div class="text-style-grid" data-testid="text-clip-style-controls">
              <label>
                {tr('폰트', 'Font', 'フォント')}
                <select bind:value={subFontFamilyDraft} data-testid="text-clip-font-select">
                  {#each TEXT_CLIP_FONT_OPTIONS as font (font.id)}
                    <option value={font.id}>{tr(font.label, font.labelEn, font.labelJa)}</option>
                  {/each}
                </select>
              </label>
              <label>
                {tr('크기(px)', 'Size (px)', 'サイズ(px)')}
                <input
                  type="number"
                  min="8"
                  max="400"
                  bind:value={subFontSizeDraft}
                  data-testid="text-clip-size-input"
                />
              </label>
              <label>
                {tr('색상', 'Color', '色')}
                <input
                  type="color"
                  bind:value={subColorDraft}
                  data-testid="text-clip-color-input"
                />
              </label>
              <label>
                {tr('위치', 'Position', '位置')}
                <select bind:value={subPositionDraft} data-testid="text-clip-position-select">
                  {#each TEXT_CLIP_POSITION_OPTIONS as pos (pos.id)}
                    <option value={pos.id}>{tr(pos.label, pos.labelEn, pos.labelJa)}</option>
                  {/each}
                </select>
              </label>
            </div>
            <div class="btn-row">
              <button type="button" class="btn primary" data-testid="text-clip-apply-btn" onclick={saveSubtitle}>{tr('자막 적용', 'Apply subtitle', '字幕を適用')}</button>
              <button type="button" class="btn" onclick={inspectSubtitleLayout}>{tr('줄수/Safe Area 검사', 'Check lines / Safe Area', '行数/Safe Areaチェック')}</button>
              <button type="button" class="btn danger" onclick={deleteSelectedSubtitle}>{tr('삭제', 'Delete', '削除')}</button>
            </div>
            {#if subCheck}
              {@const subBlocked = subCheck.clipped || subCheck.out_of_safe_area || subCheck.line_count > 3 || subCheck.missing_glyph_count > 0}
              <div class="lock-item" class:hard={subBlocked}>
                <div>
                  <strong>{subCheck.line_count}{tr('줄', ' lines', '行')}</strong> · {subCheck.box_w}×{subCheck.box_h}px
                  {#if subBlocked}
                    <div class="lock-sub">
                      {tr(`차단 사유: 줄 수 ${subCheck.line_count} · 잘림 ${subCheck.clipped ? '예' : '아니오'} · 안전 영역 이탈 ${subCheck.out_of_safe_area ? '예' : '아니오'} · 누락 글자 ${subCheck.missing_glyph_count}`, `Blocked: ${subCheck.line_count} lines · clipped ${subCheck.clipped ? 'yes' : 'no'} · out of safe area ${subCheck.out_of_safe_area ? 'yes' : 'no'} · missing glyphs ${subCheck.missing_glyph_count}`, `ブロック理由：行数${subCheck.line_count} · クリップ${subCheck.clipped ? 'はい' : 'いいえ'} · セーフエリア外${subCheck.out_of_safe_area ? 'はい' : 'いいえ'} · 欠落グリフ${subCheck.missing_glyph_count}`)}
                    </div>
                  {:else}
                    <div class="lock-sub">Safe Area PASS ({subCheck.font_id})</div>
                  {/if}
                </div>
              </div>
            {/if}
          {:else}
            <div class="empty">{tr('프로젝트에 자막 항목이 없습니다. 상단 [+ 새 자막]으로 추가하세요.', 'No subtitles in this project. Add one with [+ New subtitle] above.', 'プロジェクトに字幕がありません。上の［+ 新規字幕］で追加してください。')}</div>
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
            <h4>{tr('마커', 'Markers', 'マーカー')}</h4>
            <button type="button" class="btn" onclick={addBeatAtPlayhead}>{tr('+ 현재 헤드 마커', '+ Marker at playhead', '+ 再生ヘッドにマーカー')}</button>
          </div>
          <div class="beat-edit-panel" data-testid="beat-edit-panel">
            <div class="row-head">
              <h4>{tr('비트 자동 편집', 'Beat auto-edit', 'ビート自動編集')}</h4>
              <span class="beat-pill" data-testid="beat-marker-count">{project.timeline.markers.beats.length} {tr('마커', 'markers', 'マーカー')}</span>
            </div>
            <label class="beat-field">
              {tr('분석 오디오', 'Audio to analyze', '解析オーディオ')}
              <select bind:value={beatAssetId} data-testid="beat-asset-select" disabled={beatBusy}>
                {#each audioAssets as asset (asset.asset_id)}
                  <option value={asset.asset_id}>{assetRoleLabel(asset.role, language)} · {assetDisplayNames.get(asset.asset_id) ?? tr('미디어', 'Media', 'メディア')}</option>
                {/each}
              </select>
            </label>
            <div class="btn-row beat-actions">
              <button type="button" class="btn" disabled={beatBusy || !beatAssetId} onclick={runBeatAnalyze} data-testid="beat-analyze-btn">
                {tr('비트 분석', 'Analyze beats', 'ビート解析')}
              </button>
              <button type="button" class="btn primary" disabled={beatBusy || !beatAssetId} onclick={runBeatApplyMarkers} data-testid="beat-apply-markers-btn">
                {tr('비트 마커 자동 배치', 'Place beat markers', 'ビートマーカーを自動配置')}
              </button>
            </div>
            <label class="chk-row">
              <input type="checkbox" bind:checked={beatSyncEnabled} data-testid="beat-sync-toggle" />
              {tr('컷 전환을 비트에 맞춤 (비트 동기화 AI 편집)', 'Snap cuts to beats (beat-sync AI edit)', 'カット切替をビートに合わせる（ビート同期AI編集）')}
            </label>
            <label class="beat-field">
              {tr('에너지 강도', 'Energy strength', 'エネルギー強度')} <strong>{beatEnergyStrength}%</strong>
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                bind:value={beatEnergyStrength}
                data-testid="beat-energy-strength"
                disabled={beatBusy}
              />
              <span class="beat-hint">{tr('높은 구간은 짧게, 낮은 구간은 길게 컷 조절', 'Shorter cuts in high-energy sections, longer in low-energy ones', '高い区間は短く、低い区間は長くカット調整')}</span>
            </label>
            <div class="btn-row beat-actions">
              <button type="button" class="btn" disabled={beatBusy || !beatAssetId} onclick={runBeatPlanPreview} data-testid="beat-plan-btn">
                {tr('컷 계획 미리보기', 'Preview cut plan', 'カット計画プレビュー')}
              </button>
              <button type="button" class="btn primary" disabled={beatBusy || !beatAssetId} onclick={runBeatApplyCuts} data-testid="beat-apply-cuts-btn">
                {tr('비트 동기화 컷 적용', 'Apply beat-sync cuts', 'ビート同期カットを適用')}
              </button>
            </div>
            <section class="mv-punch" data-testid="mv-beat-punch">
              <div class="row-head"><h4>{tr('MV 연출 스킬 · 비트 펀치', 'MV effect · Beat Punch', 'MV演出スキル · ビートパンチ')}</h4><span class="beat-pill">{tr('비파괴', 'Non-destructive', '非破壊')}</span></div>
              <p class="beat-hint">{tr('선택한 클립에 강한 비트 순간 확대 후 복귀를 넣습니다. 원본 컷과 오디오 위치는 유지됩니다.', 'Adds a quick zoom-in and return on strong beats in the selected clips. Original cuts and audio positions are preserved.', '選択クリップの強いビートで拡大して戻る動きを入れます。元のカットとオーディオ位置は維持されます。')}</p>
              <label class="beat-field">{tr('강도', 'Intensity', '強度')} <strong>{mvPunchIntensity}%</strong>
                <input type="range" min="0" max="100" step="5" bind:value={mvPunchIntensity} data-testid="mv-punch-intensity" />
              </label>
              <label class="beat-field">{tr('빈도', 'Frequency', '頻度')} <strong>{mvPunchFrequency}%</strong>
                <input type="range" min="0" max="100" step="5" bind:value={mvPunchFrequency} data-testid="mv-punch-frequency" />
              </label>
              <label class="chk-row"><input type="checkbox" bind:checked={mvPunchAdaptive} data-testid="mv-punch-adaptive" /> {tr('곡 에너지에 따라 강도 조절', 'Adjust intensity by song energy', '曲のエネルギーに応じて強度を調整')}</label>
              <div class="btn-row beat-actions">
                <button type="button" class="btn" onclick={previewMvPunchPlan} data-testid="mv-punch-plan">{tr('적용 계획 계산', 'Calculate plan', '適用計画を計算')}</button>
                <button type="button" class="btn primary" disabled={!selectedClipIds.length} onclick={applyMvPunchPlan} data-testid="mv-punch-apply">{tr('선택 클립에 적용', 'Apply to selected clips', '選択クリップに適用')}</button>
              </div>
              {#if mvPunchPlan}
                <div class="beat-summary" data-testid="mv-punch-plan-summary">
                  {#each mvPunchPlan as item (item.clip.clip_id)}
                  <div><code>{clipDisplayNames.get(item.clip.clip_id) ?? tr('클립', 'Clip', 'クリップ')}</code> · {item.plan.events.length}{tr('회', ' hits', '回')} · {item.plan.events.map((event: any) => `${event.timelineFrame}f (${event.peakScale.toFixed(3)}×)`).join(', ') || tr('적용 대상 비트 없음', 'No beats to apply', '適用対象のビートなし')}</div>
                  {/each}
                </div>
              {/if}
            </section>
            {#if beatAnalysis}
              <div class="beat-summary" data-testid="beat-analysis-summary">
                <div><strong>{beatAnalysis.bpm.toFixed(2)} BPM</strong> · {tr('신뢰도', 'Confidence', '信頼度')} {(beatAnalysis.bpm_confidence * 100).toFixed(0)}%</div>
                <div>{tr('비트', 'Beats', 'ビート')} {beatAnalysis.beat_count}{tr('개', '', '個')} · <span class="strong-beat">{tr('강박', 'Downbeat', '強拍')} {beatAnalysis.downbeat_count}</span> / <span class="weak-beat">{tr('약박', 'Weak beat', '弱拍')} {beatAnalysis.weak_count}</span></div>
                <div>{tr('처리', 'Processed in', '処理')} {beatAnalysis.total_ms.toFixed(1)}ms ({tr('디코드', 'decode', 'デコード')} {beatAnalysis.decode_ms.toFixed(1)}ms + {tr('분석', 'analysis', '解析')} {beatAnalysis.analysis_ms.toFixed(1)}ms)</div>
                <div class="energy-curve" data-testid="beat-energy-curve" aria-label={tr('구간 에너지 곡선', 'Section energy curve', '区間エネルギーカーブ')}>
                  {#each beatAnalysis.energy_curve as point (`ec:${point.frame}`)}
                    <span
                      class="energy-bar"
                      class:high={point.energy > 0.66}
                      class:low={point.energy < 0.33}
                      style={`height:${Math.max(2, Math.round(point.energy * 26))}px`}
                      title={tr(`${point.time_sec.toFixed(1)}s · 에너지 ${(point.energy * 100).toFixed(0)}%`, `${point.time_sec.toFixed(1)}s · energy ${(point.energy * 100).toFixed(0)}%`, `${point.time_sec.toFixed(1)}s · エネルギー${(point.energy * 100).toFixed(0)}%`)}
                    ></span>
                  {/each}
                </div>
              </div>
            {/if}
            {#if beatPlan}
              <div class="beat-summary" data-testid="beat-plan-summary">
                <div><strong>{tr('컷', 'Cuts', 'カット')} {beatPlan.total_cuts}{tr('개', '', '個')}</strong> · {tr('평균', 'avg', '平均')} {beatPlan.avg_cut_sec.toFixed(2)}s ({beatPlan.min_cut_sec.toFixed(2)}~{beatPlan.max_cut_sec.toFixed(2)}s)</div>
                <div>{tr('고에너지 짧은 컷', 'High-energy short cuts', '高エネルギー短カット')} {beatPlanHighCount} · {tr('저에너지 긴 컷', 'Low-energy long cuts', '低エネルギー長カット')} {beatPlanLowCount} · {tr('강도', 'Intensity', '強度')} {Math.round(beatPlan.energy_strength * 100)}%</div>
              </div>
            {/if}
            {#if beatStatus}
              <div class="beat-status" class:error={Boolean(beatError)} data-testid="beat-edit-status">{beatStatus}</div>
            {/if}
          </div>

          <VisualizerPanel
            {language}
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
            {language}
            markers={userMarkers}
            {playheadFrame}
            {totalFrames}
            fps={fps.num / Math.max(1, fps.den)}
            onMarkersChange={onUserMarkersChange}
            {onSeek}
          />

          {#if selectedBeat}
            <div class="kv"><span>{tr('마커', 'Marker', 'マーカー')}</span><code>{selectedBeatDisplayName}</code></div>
            <div class="kv"><span>{tr('강약', 'Strength', '強弱')}</span><strong data-testid="beat-strength-label">{beatStrengthLabel(selectedBeat)}</strong></div>
            <div class="io-grid">
              <label>{tr('프레임', 'Frame', 'フレーム')} <input type="number" bind:value={beatFrameDraft} min="0" /></label>
              <label>
                {tr('유형', 'Type', '種類')}
                <select bind:value={beatKindDraft}>
                  <option value="downbeat_grid">{markerKindLabel('downbeat_grid')}</option>
                  <option value="choreo_cue">{markerKindLabel('choreo_cue')}</option>
                  <option value="part_boundary">{markerKindLabel('part_boundary')}</option>
                </select>
              </label>
            </div>
            <label class="chk-row">
              <input type="checkbox" bind:checked={beatCutIntentDraft} /> {tr('컷 기준으로 사용', 'Use as cut point', 'カット基準として使用')}
            </label>
            <label class="chk-row">
              <input
                type="checkbox"
                checked={beatDownbeatDraft === true}
                onchange={(e) => {
                  beatDownbeatDraft = (e.currentTarget as HTMLInputElement).checked;
                }}
                data-testid="beat-downbeat-checkbox"
              /> {tr('강박으로 표시', 'Mark as downbeat', '強拍として表示')}
            </label>
            <div class="btn-row">
              <button type="button" class="btn" onclick={saveBeatMove}>{tr('마커 저장/이동', 'Save/move marker', 'マーカーを保存/移動')}</button>
              <button type="button" class="btn danger" onclick={deleteBeat}>{tr('마커 삭제', 'Delete marker', 'マーカーを削除')}</button>
            </div>
          {/if}

          {#if project.timeline.markers.vocal_sync_anchors.length > 0}
            <div class="anchors-list">
              {#each project.timeline.markers.vocal_sync_anchors as anchor, anchorIndex (anchor.anchor_id)}
                <div class="anchor-item">
                  <span>{tr('보컬 앵커', 'Vocal anchor', 'ボーカルアンカー')} {anchorIndex + 1} @ {anchor.song_time.num}{tr('프레임', ' frames', 'フレーム')} ({anchor.verified_by === 'human' ? tr('사람 검증됨', 'Human-verified', '人による検証済み') : tr('검증 필요', 'Needs verification', '検証が必要')})</span>
                  {#if anchor.verified_by !== 'human'}
                    <button
                      type="button"
                      class="btn"
                      onclick={() => onCommand({ VerifyVocalAnchor: { anchor_id: anchor.anchor_id } })}
                    >
                      {tr('사람 검증', 'Verify (human)', '人による検証')}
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
    flex: 1 1 0%;
    min-height: 0;
    overflow-y: scroll;
    overflow-x: hidden;
    scrollbar-gutter: stable;
    scrollbar-width: thin;
    padding-right: 2px;
    padding-bottom: 10px;
  }
  .inspector-tab-body::-webkit-scrollbar {
    width: 8px;
  }
  .inspector-tab-body::-webkit-scrollbar-thumb {
    background: #334155;
    border-radius: 4px;
  }
  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: max-content;
  }
  .tab-panel > :global(*) {
    flex-shrink: 0;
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
