<script lang="ts">
  import { checkShortsSubtitle, fetchAssetPreviewInfo } from '../../lib/editor/api';
  import { buildAssetPreviewMeta, buildAssetThumbnailUrl } from '../../lib/editor/mediaPreview';
  import { makeTimeRange } from '../../lib/editor/timelineMath';
  import { hasRenderableClips } from '../../lib/editor/renderReadiness';
  import ShortsMixPanel from './ShortsMixPanel.svelte';
  import EffectsPanel from './EffectsPanel.svelte';
  import AudioEffectsPanel from './AudioEffectsPanel.svelte';
  import EditorIcon from './EditorIcon.svelte';
  import type {
    AssetPreviewInfo,
    EditOutcomeResp,
    JsonBeat,
    JsonProject,
    JsonSubtitle,
    PreRenderStatusDto,
    SubtitleCheckMetrics,
  } from '../../lib/editor/types';

  interface Props {
    project: JsonProject;
    selectedClipIds: string[];
    selectedSubtitleId: string | null;
    selectedBeatId: string | null;
    playheadFrame: number;
    sourceAssetId?: string;
    sourceRangeFrames?: { start: number; end: number } | null;
    preRenderGate: PreRenderStatusDto;
    onCommand: (cmd: unknown) => void;
    onOutcome?: (resp: EditOutcomeResp) => void;
    onOpenExport?: () => void;
    onReplaceSelected?: () => void;
    onSelectSubtitle?: (subtitleId: string) => void;
    onStatusError?: (msg: string) => void;
    onImeCompositionStart: () => void;
    onImeCompositionEnd: () => void;
  }

  let {
    project,
    selectedClipIds,
    selectedSubtitleId,
    selectedBeatId,
    playheadFrame,
    sourceAssetId = '',
    sourceRangeFrames = null,
    preRenderGate,
    onCommand,
    onOutcome,
    onOpenExport,
    onReplaceSelected,
    onSelectSubtitle,
    onStatusError,
    onImeCompositionStart,
    onImeCompositionEnd,
  }: Props = $props();

  const fps = $derived(project.timeline.sequence.fps);

  const primaryClip = $derived(
    project.timeline.clips.find((c) => c.clip_id === selectedClipIds[0]) ?? null
  );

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
  const INSPECTOR_TABS: Array<{ id: InspectorTab; label: string; icon: 'clip' | 'audio' | 'effects' | 'subtitle' | 'marker' }> = [
    { id: 'clip', label: '클립', icon: 'clip' },
    { id: 'audio', label: '오디오', icon: 'audio' },
    { id: 'effects', label: '색감·효과', icon: 'effects' },
    { id: 'subtitle', label: '자막', icon: 'subtitle' },
    { id: 'marker', label: '마커', icon: 'marker' },
  ];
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
  let subCheck = $state<SubtitleCheckMetrics | null>(null);
  let beatFrameDraft = $state(0);
  let beatKindDraft = $state<'downbeat_grid' | 'choreo_cue' | 'part_boundary'>('choreo_cue');
  let beatCutIntentDraft = $state(true);

  $effect(() => {
    if (selectedSubtitle) {
      subTextDraft = selectedSubtitle.text;
      subStartDraft = selectedSubtitle.tl_range.start.num;
      subEndDraft = selectedSubtitle.tl_range.end.num;
    }
  });

  $effect(() => {
    if (selectedBeat) {
      beatFrameDraft = selectedBeat.time.num;
      beatKindDraft = selectedBeat.kind;
      beatCutIntentDraft = selectedBeat.cut_intent;
    }
  });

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

  function saveSubtitle() {
    if (!selectedSubtitle) return;
    onCommand({
      UpdateSubtitle: {
        subtitle_id: selectedSubtitle.subtitle_id,
        new_tl_range: makeTimeRange(subStartDraft, Math.max(subStartDraft + 1, subEndDraft), fps),
        new_text: subTextDraft,
      },
    });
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
    const endF = Math.min(maxEnd, startF + 45);
    onCommand({
      AddSubtitle: {
        subtitle: {
          subtitle_id: `sub_man_${Date.now().toString(36)}`,
          track_id: subTrack.track_id,
          tl_range: makeTimeRange(startF, Math.max(startF + 1, endF), fps),
          text: subTextDraft.trim() || '새 한글 자막',
          language: 'ko',
          font_sha256: null,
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
        class:ok={preRenderGate.ok}
        data-testid="pre-render-gate"
        data-gate-state={preRenderGate.ok ? 'PASS' : 'BLOCKED'}
      >
        {preRenderGate.ok ? '출력 준비 PASS' : '출력 차단'}
      </span>
    {/if}
  </header>

  {#if !preRenderGate.ok && preRenderGate.diagnostics.length > 0}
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
        <span>{tab.label}</span>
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
        <section class="card">
          <h4>선택 클립</h4>
          {#if primaryClip}
            <div class="kv"><span>클립</span><code>{primaryClip.clip_id}</code></div>
            <div class="kv"><span>트랙 / 자산</span><code>{primaryClip.track_id} / {primaryClip.asset_id}</code></div>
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
                    <code>{sourceAssetId}</code>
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
        <EffectsPanel clip={primaryClip} {fps} {onCommand} {project} {selectedClipIds} />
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
            <div class="kv"><span>자막</span><code>{selectedSubtitle.subtitle_id}</code></div>
            <div class="io-grid">
              <label>시작(프레임) <input type="number" bind:value={subStartDraft} min="0" /></label>
              <label>끝(프레임) <input type="number" bind:value={subEndDraft} min="1" /></label>
            </div>
            <textarea
              rows="3"
              class="sub-textarea"
              bind:value={subTextDraft}
              oncompositionstart={onImeCompositionStart}
              oncompositionend={onImeCompositionEnd}
              onkeydown={handleSubtitleTextareaKeydown}
              placeholder="한글 자막 입력 (Cmd/Ctrl+Enter 확정 / Esc 블러)"
            ></textarea>
            <div class="btn-row">
              <button type="button" class="btn primary" onclick={saveSubtitle}>자막 적용</button>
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
          {#if selectedBeat}
            <div class="kv"><span>마커</span><code>{selectedBeat.beat_id}</code></div>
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
            <div class="btn-row">
              <button type="button" class="btn" onclick={saveBeatMove}>마커 저장/이동</button>
              <button type="button" class="btn danger" onclick={deleteBeat}>마커 삭제</button>
            </div>
          {/if}

          {#if project.timeline.markers.vocal_sync_anchors.length > 0}
            <div class="anchors-list">
              {#each project.timeline.markers.vocal_sync_anchors as anchor (anchor.anchor_id)}
                <div class="anchor-item">
                  <span>{anchor.anchor_id} @ {anchor.song_time.num}프레임 ({anchor.verified_by === 'human' ? '사람 검증됨' : '검증 필요'})</span>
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
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 4px;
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
    gap: 4px;
    min-width: 0;
    height: 26px;
    padding: 0 3px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: #94a3b8;
    font-size: 10.5px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    overflow: hidden;
    cursor: pointer;
  }
  .inspector-tab span {
    overflow: hidden;
    text-overflow: ellipsis;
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
    }
    .inspector-tab {
      height: 24px;
      font-size: 10px;
    }
    .inspector-tab :global(svg) {
      display: none;
    }
    .card {
      padding: 6px;
      gap: 4px;
    }
  }
</style>
