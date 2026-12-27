<script lang="ts">
  import { untrack } from 'svelte';
  import { setShortsAudioMix, setShortsTransform } from '../../lib/editor/api';
  import { buildClipDisplayNames } from '../../lib/editor/mediaPreview';
  import {
    fill916TransformPreset,
    identityTransform,
    listEditableShortsAudioClips,
    summarizeShortsWorkspace,
    SHORTS_HEIGHT,
    SHORTS_WIDTH,
    validateClipAudioMixDraft,
  } from '../../lib/editor/u11Shorts';
  import type {
    EditOutcomeResp,
    JsonClip,
    JsonProject,
    JsonTransform,
  } from '../../lib/editor/types';
  import type { Language } from '../../lib/i18n';

  interface Props {
    project: JsonProject;
    selectedClipIds: string[];
    onOutcome: (resp: EditOutcomeResp) => void;
    onError: (message: string) => void;
    onOpenExport?: () => void;
    language?: Language;
  }

  interface AudioMixDraft {
    gainMilliDb: number;
    muted: boolean;
    fadeInFrames: number;
    fadeOutFrames: number;
  }

  let { project, selectedClipIds, onOutcome, onError, onOpenExport, language = 'ko' }: Props = $props();
  const tr = (ko: string, en: string, ja: string) => (language === 'ja' ? ja : language === 'en' ? en : ko);

  let summary = $derived(summarizeShortsWorkspace(project));
  const clipDisplayNames = $derived(
    buildClipDisplayNames(project.timeline.clips, project.assets)
  );
  const clipDisplayLabel = (clip: JsonClip) =>
    clipDisplayNames.get(clip.clip_id) ?? tr('클립', 'Clip', 'クリップ');

  let videoClips = $derived.by(() => {
    const videoTrackIds = new Set(
      project.timeline.tracks.filter((t) => t.kind === 'video').map((t) => t.track_id),
    );
    return project.timeline.clips.filter((c) => videoTrackIds.has(c.track_id));
  });

  let activeVideoClip: JsonClip | null = $derived.by(() => {
    for (const id of selectedClipIds) {
      const match = videoClips.find((c) => c.clip_id === id);
      if (match) return match;
    }
    return videoClips[0] ?? null;
  });

  let editableAudioItems = $derived(listEditableShortsAudioClips(project));
  let hasGuideTracks = $derived(
    project.timeline.tracks.some(
      (t) => t.kind === 'audio_vocal_guide' || t.kind === 'audio_mr_guide',
    ),
  );

  let busy = $state(false);
  let mixMessage = $state('');
  let transformClipKey = $state('');
  let transformRevKey = $state(-1);

  let xMicro = $state(0);
  let yMicro = $state(0);
  let scaleMicro = $state(1_000_000);
  let opacityMicro = $state(1_000_000);
  let cropLeftMicro = $state(0);
  let cropRightMicro = $state(0);
  let cropTopMicro = $state(0);
  let cropBottomMicro = $state(0);

  let audioDrafts = $state<Record<string, AudioMixDraft>>({});

  function readClipTransform(clip: JsonClip): JsonTransform {
    return clip.transform ?? identityTransform();
  }

  function syncTransformDraft(clip: JsonClip) {
    const t = readClipTransform(clip);
    xMicro = t.x_micro;
    yMicro = t.y_micro;
    scaleMicro = t.scale_x_micro;
    opacityMicro = t.opacity_micro;
    cropLeftMicro = t.crop.left_micro;
    cropRightMicro = t.crop.right_micro;
    cropTopMicro = t.crop.top_micro;
    cropBottomMicro = t.crop.bottom_micro;
  }

  $effect(() => {
    const clip = activeVideoClip;
    const rev = project.current_rev;
    untrack(() => {
      if (!clip) {
        transformClipKey = '';
        transformRevKey = rev;
        return;
      }
      if (clip.clip_id !== transformClipKey || rev !== transformRevKey) {
        transformClipKey = clip.clip_id;
        transformRevKey = rev;
        syncTransformDraft(clip);
      }
    });
  });

  $effect(() => {
    const items = editableAudioItems;
    const _rev = project.current_rev;
    untrack(() => {
      const next: Record<string, AudioMixDraft> = {};
      for (const { clip } of items) {
        next[clip.clip_id] = {
          gainMilliDb: clip.audio_link.gain_milli_db,
          muted: clip.audio_link.muted,
          fadeInFrames:
            clip.transition_in?.kind === 'fade_in' ? clip.transition_in.duration.num : 0,
          fadeOutFrames:
            clip.transition_out?.kind === 'fade_out' ? clip.transition_out.duration.num : 0,
        };
      }
      audioDrafts = next;
    });
  });

  async function submitTransform(transform: JsonTransform) {
    if (!activeVideoClip || busy) return;
    busy = true;
    mixMessage = '';
    try {
      const resp = await setShortsTransform({
        clip_id: activeVideoClip.clip_id,
        transform,
      });
      onOutcome(resp);
      if (resp.outcome.Committed) {
        mixMessage = `${tr('9:16 리프레임 커밋 완료', '9:16 reframe committed', '9:16リフレームをコミットしました')} (${clipDisplayLabel(activeVideoClip)})`;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : tr('리프레임 적용 실패', 'Failed to apply reframe', 'リフレームの適用に失敗しました');
      mixMessage = msg;
      onError(msg);
    } finally {
      busy = false;
    }
  }

  function applyFitPreset() {
    const next = identityTransform();
    xMicro = next.x_micro;
    yMicro = next.y_micro;
    scaleMicro = next.scale_x_micro;
    opacityMicro = next.opacity_micro;
    cropLeftMicro = 0;
    cropRightMicro = 0;
    cropTopMicro = 0;
    cropBottomMicro = 0;
    void submitTransform(next);
  }

  function applyFill916Preset() {
    const seq = project.timeline.sequence;
    const canvasW = seq.width > 0 ? seq.width : SHORTS_WIDTH;
    const canvasH = seq.height > 0 ? seq.height : SHORTS_HEIGHT;
    const next = fill916TransformPreset(1920, 1080, canvasW, canvasH, 0, 0);
    xMicro = next.x_micro;
    yMicro = next.y_micro;
    scaleMicro = next.scale_x_micro;
    opacityMicro = next.opacity_micro;
    cropLeftMicro = 0;
    cropRightMicro = 0;
    cropTopMicro = 0;
    cropBottomMicro = 0;
    void submitTransform(next);
  }

  function applyCustomTransform() {
    const cleanScale = Math.max(10_000, Math.round(Number(scaleMicro) || 1_000_000));
    const cleanOpacity = Math.max(0, Math.min(1_000_000, Math.round(Number(opacityMicro) || 0)));
    void submitTransform({
      x_micro: Math.round(Number(xMicro) || 0),
      y_micro: Math.round(Number(yMicro) || 0),
      scale_x_micro: cleanScale,
      scale_y_micro: cleanScale,
      crop: {
        left_micro: Math.max(0, Math.round(Number(cropLeftMicro) || 0)),
        right_micro: Math.max(0, Math.round(Number(cropRightMicro) || 0)),
        top_micro: Math.max(0, Math.round(Number(cropTopMicro) || 0)),
        bottom_micro: Math.max(0, Math.round(Number(cropBottomMicro) || 0)),
      },
      opacity_micro: cleanOpacity,
      keyframes: [],
    });
  }

  function clipDurationFrames(clip: JsonClip): number {
    return Math.max(1, clip.tl_range.end.num - clip.tl_range.start.num);
  }

  function trackKindLabel(kind: string): string {
    if (kind === 'audio_dialogue') return tr('대화', 'Dialogue', '会話');
    if (kind === 'audio_sfx') return tr('효과음', 'SFX', '効果音');
    if (kind === 'audio_bgm') return tr('배경음', 'BGM', 'BGM');
    return kind;
  }

  function translateWarning(warning: string): string {
    const dims = warning.match(/^세로 9:16이 아닙니다 \((\d+)×(\d+)\)\.$/);
    if (dims) return `${tr('세로 9:16이 아닙니다', 'Not vertical 9:16', '縦型9:16ではありません')} (${dims[1]}×${dims[2]}).`;
    switch (warning) {
      case '쇼츠 시퀀스가 아닙니다.':
        return tr('쇼츠 시퀀스가 아닙니다.', 'Not a Shorts sequence.', 'ショートのシーケンスではありません。');
      case '대사 클립이 없습니다.':
        return tr('대사 클립이 없습니다.', 'No dialogue clips.', 'セリフクリップがありません。');
      case '배경음 클립이 없습니다.':
        return tr('배경음 클립이 없습니다.', 'No BGM clips.', 'BGMクリップがありません。');
      case '자막이 없습니다.':
        return tr('자막이 없습니다.', 'No subtitles.', '字幕がありません。');
      default:
        return warning;
    }
  }

  function translateMixReason(reason: string): string {
    switch (reason) {
      case '게인은 -60.0dB ~ +24.0dB 범위여야 합니다.':
        return tr('게인은 -60.0dB ~ +24.0dB 범위여야 합니다.', 'Gain must be between -60.0dB and +24.0dB.', 'ゲインは-60.0dB〜+24.0dBの範囲でなければなりません。');
      case '페이드 프레임은 0 이상이어야 합니다.':
        return tr('페이드 프레임은 0 이상이어야 합니다.', 'Fade frames must be 0 or more.', 'フェードフレームは0以上でなければなりません。');
      case '페이드 인+아웃 길이가 클립 길이를 초과합니다.':
        return tr('페이드 인+아웃 길이가 클립 길이를 초과합니다.', 'Fade in + out exceeds the clip length.', 'フェードイン+アウトの長さがクリップの長さを超えています。');
      default:
        return reason;
    }
  }

  async function applyAudioMix(clip: JsonClip) {
    if (busy) return;
    const draft = audioDrafts[clip.clip_id];
    if (!draft) return;
    const check = validateClipAudioMixDraft({
      gainMilliDb: Math.round(Number(draft.gainMilliDb) || 0),
      fadeInFrames: Math.round(Number(draft.fadeInFrames) || 0),
      fadeOutFrames: Math.round(Number(draft.fadeOutFrames) || 0),
      clipLengthFrames: clipDurationFrames(clip),
    });
    if (!check.ok) {
      mixMessage = translateMixReason(check.reason);
      onError(translateMixReason(check.reason));
      return;
    }

    busy = true;
    mixMessage = '';
    try {
      const resp = await setShortsAudioMix({
        clip_id: clip.clip_id,
        gain_milli_db: Math.round(Number(draft.gainMilliDb) || 0),
        muted: Boolean(draft.muted),
        fade_in_frames: Math.round(Number(draft.fadeInFrames) || 0),
        fade_out_frames: Math.round(Number(draft.fadeOutFrames) || 0),
      });
      onOutcome(resp);
      if (resp.outcome.Committed) {
        mixMessage = `${tr('오디오 믹스 커밋 완료', 'Audio mix committed', 'オーディオミックスをコミットしました')} (${clipDisplayLabel(clip)})`;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : tr('오디오 믹스 적용 실패', 'Failed to apply audio mix', 'オーディオミックスの適用に失敗しました');
      mixMessage = msg;
      onError(msg);
    } finally {
      busy = false;
    }
  }
</script>

<section class="shorts-card" data-testid="shorts-workspace-card">
  <div class="head-row">
    <h4>{tr('세로 쇼츠 작업', 'Vertical Shorts', '縦型ショート')}</h4>
    <span class="role-pill">{summary.width}×{summary.height} · {summary.durationFrames}f</span>
  </div>
  <div class="summary-chips" data-testid="shorts-summary-chips">
    <span>{tr('대사', 'Dialogue', 'セリフ')} {summary.dialogueCount}</span>
    <span>{tr('효과음', 'SFX', '効果音')} {summary.sfxCount}</span>
    <span>{tr('배경음', 'BGM', 'BGM')} {summary.bgmCount}</span>
    <span>{tr('자막', 'Subtitles', '字幕')} {summary.subtitleCount}</span>
    <span>{tr('가이드 차단', 'Guide blocked', 'ガイド除外')} {summary.guideTrackCount}{tr('트랙', ' tracks', 'トラック')}</span>
  </div>
  {#each summary.warnings as warning (warning)}
    <div class="guide-lock-banner">{translateWarning(warning)}</div>
  {/each}
  <button
    type="button"
    class="sbtn primary"
    data-testid="shorts-open-export-btn"
    onclick={() => onOpenExport?.()}
  >
    {tr('세로 쇼츠 출력', 'Export vertical Shorts', '縦型ショートを書き出し')} (1080×1920)
  </button>
  <div class="muted-note">{tr('출력 전 대사·배경음·자막을 조정하고, 전편 시청·청취는 사람 확인 S-01~S-05에 기록합니다.', 'Adjust dialogue, BGM, and subtitles before export; record the full watch/listen check in human checks S-01 to S-05.', '書き出し前にセリフ・BGM・字幕を調整し、全編の視聴・試聴は人の確認S-01〜S-05に記録します。')}</div>
</section>

<section class="shorts-card" data-testid="shorts-reframe-card">
  <div class="head-row">
    <h4>{tr('9:16 리프레임', '9:16 Reframe', '9:16リフレーム')}</h4>
    {#if activeVideoClip}
      <code>{clipDisplayLabel(activeVideoClip)}</code>
    {/if}
  </div>

  {#if activeVideoClip}
    <div class="preset-row">
      <button type="button" class="sbtn" disabled={busy} onclick={applyFitPreset}>
        {tr('맞춤 (1.0x 레터박스)', 'Fit (1.0x letterbox)', 'フィット (1.0x レターボックス)')}
      </button>
      <button type="button" class="sbtn accent" disabled={busy} onclick={applyFill916Preset}>
        {tr('9:16 채우기 (~3.16x)', 'Fill 9:16 (~3.16x)', '9:16を埋める (~3.16x)')}
      </button>
    </div>

    <div class="grid-2">
      <label>
        {tr('크기', 'Size', 'サイズ')}
        <input type="number" bind:value={scaleMicro} step="50000" min="10000" />
      </label>
      <label>
        {tr('불투명도', 'Opacity', '不透明度')}
        <input type="number" bind:value={opacityMicro} step="50000" min="0" max="1000000" />
      </label>
      <label>
        {tr('가로 이동', 'Horizontal shift', '横方向の移動')}
        <input type="number" bind:value={xMicro} step="50000" />
      </label>
      <label>
        {tr('세로 이동', 'Vertical shift', '縦方向の移動')}
        <input type="number" bind:value={yMicro} step="50000" />
      </label>
      <label>
        {tr('좌측 자르기', 'Crop left', '左クロップ')}
        <input type="number" bind:value={cropLeftMicro} step="25000" min="0" max="999999" />
      </label>
      <label>
        {tr('우측 자르기', 'Crop right', '右クロップ')}
        <input type="number" bind:value={cropRightMicro} step="25000" min="0" max="999999" />
      </label>
      <label>
        {tr('상단 자르기', 'Crop top', '上クロップ')}
        <input type="number" bind:value={cropTopMicro} step="25000" min="0" max="999999" />
      </label>
      <label>
        {tr('하단 자르기', 'Crop bottom', '下クロップ')}
        <input type="number" bind:value={cropBottomMicro} step="25000" min="0" max="999999" />
      </label>
    </div>

    <button
      type="button"
      class="sbtn primary"
      disabled={busy}
      onclick={applyCustomTransform}
    >
      {tr('리프레임 적용', 'Apply reframe', 'リフレームを適用')}
    </button>
  {:else}
    <div class="muted-note">{tr('V1 비디오 클립이 없습니다.', 'No V1 video clip.', 'V1ビデオクリップがありません。')}</div>
  {/if}
</section>

<section class="shorts-card" data-testid="shorts-audio-mix-card">
  <div class="head-row">
    <h4>{tr('쇼츠 오디오 믹스', 'Shorts Audio Mix', 'ショートのオーディオミックス')}</h4>
    <span class="role-pill">{tr('3트랙', '3 tracks', '3トラック')}</span>
  </div>

  {#if hasGuideTracks}
    <div class="guide-lock-banner">
      {tr('가이드 트랙과 가이드 역할 오디오는 믹스·렌더 출력에서 자동 제외됩니다.', 'Guide tracks and guide-role audio are automatically excluded from the mix and render output.', 'ガイドトラックとガイド役割のオーディオは、ミックスとレンダー出力から自動的に除外されます。')}
    </div>
  {/if}

  {#if editableAudioItems.length === 0}
    <div class="muted-note">{tr('편집 가능한 대화·효과음·배경음 클립이 없습니다.', 'No editable dialogue, SFX, or BGM clips.', '編集可能な会話・効果音・BGMクリップがありません。')}</div>
  {:else}
    <div class="audio-list">
      {#each editableAudioItems as item (item.clip.clip_id)}
        {@const draft = audioDrafts[item.clip.clip_id]}
        {#if draft}
          <div class="audio-row">
            <div class="audio-row-head">
              <strong>{trackKindLabel(item.trackKind)}</strong>
              <code>{clipDisplayLabel(item.clip)} ({clipDurationFrames(item.clip)}f)</code>
            </div>
            <label class="gain-slider">
              <span>{tr('볼륨', 'Volume', '音量')} {(draft.gainMilliDb / 1000).toFixed(1)} dB</span>
              <input
                type="range"
                min="-60"
                max="24"
                step="0.5"
                value={draft.gainMilliDb / 1000}
                oninput={(ev) => {
                  draft.gainMilliDb = Math.round(Number((ev.currentTarget as HTMLInputElement).value) * 1000);
                }}
              />
            </label>
            <div class="grid-3">
              <label>
                {tr('게인', 'Gain', 'ゲイン')} (milli-dB)
                <input
                  type="number"
                  step="500"
                  min="-60000"
                  max="24000"
                  bind:value={draft.gainMilliDb}
                />
              </label>
              <label>
                {tr('페이드 인', 'Fade in', 'フェードイン')} ({tr('프레임', 'frames', 'フレーム')})
                <input
                  type="number"
                  min="0"
                  max={clipDurationFrames(item.clip)}
                  bind:value={draft.fadeInFrames}
                />
              </label>
              <label>
                {tr('페이드 아웃', 'Fade out', 'フェードアウト')} ({tr('프레임', 'frames', 'フレーム')})
                <input
                  type="number"
                  min="0"
                  max={clipDurationFrames(item.clip)}
                  bind:value={draft.fadeOutFrames}
                />
              </label>
            </div>
            <div class="audio-actions">
              <label class="chk-inline">
                <input type="checkbox" bind:checked={draft.muted} />
                {tr('음소거', 'Mute', 'ミュート')} ({(draft.gainMilliDb / 1000).toFixed(1)} dB)
              </label>
              <button
                type="button"
                class="sbtn primary"
                disabled={busy}
                onclick={() => applyAudioMix(item.clip)}
              >
                {tr('믹스 적용', 'Apply mix', 'ミックスを適用')}
              </button>
            </div>
          </div>
        {/if}
      {/each}
    </div>
  {/if}

  {#if mixMessage}
    <div class="mix-feedback">{mixMessage}</div>
  {/if}
</section>

<style>
  .shorts-card {
    background: #0e1420;
    border: 1px solid #2b3a55;
    border-radius: 7px;
    padding: 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 11px;
  }
  .head-row,
  .audio-row-head,
  .audio-actions,
  .preset-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .shorts-card h4 {
    margin: 0;
    font-size: 12px;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .shorts-card code {
    color: #e2e8f0;
    font-size: 10px;
  }
  .role-pill {
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: var(--mc-tungsten-amber, #f2a33c);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
  }
  .guide-lock-banner {
    background: #231a10;
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
    border-radius: 5px;
    padding: 5px 7px;
    font-size: 10px;
    line-height: 1.35;
  }
  .grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
  }
  .grid-3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 5px;
  }
  .grid-2 label,
  .grid-3 label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    color: #94a3b8;
    font-size: 10px;
  }
  .grid-2 input,
  .grid-3 input {
    background: #090d14;
    color: #e2e8f0;
    border: 1px solid #2f3d56;
    border-radius: 4px;
    padding: 3px 5px;
    font-size: 11px;
    width: 100%;
    box-sizing: border-box;
  }
  .audio-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .audio-row {
    background: #121a28;
    border: 1px solid #26354d;
    border-radius: 6px;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .chk-inline {
    display: flex;
    align-items: center;
    gap: 4px;
    color: #cbd5e1;
    font-size: 10px;
  }
  .sbtn {
    background: #1f2a3d;
    color: #e2e8f0;
    border: 1px solid #394b6b;
    border-radius: 5px;
    padding: 4px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .sbtn.accent {
    background: #0f3a4a;
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .sbtn.primary {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .sbtn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .mix-feedback {
    color: var(--mc-ok, #57c98a);
    font-size: 10px;
  }
  .summary-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .summary-chips span {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: var(--mc-tungsten-amber, #f2a33c);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 999px;
    padding: 1px 7px;
    font-size: 10px;
  }
  .gain-slider {
    display: flex;
    align-items: center;
    gap: 8px;
    color: #cbd5e1;
    font-size: 10px;
  }
  .gain-slider input {
    flex: 1;
  }
  .muted-note {
    color: #64748b;
  }
</style>
