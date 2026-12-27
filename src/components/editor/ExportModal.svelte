<script lang="ts">
  import {
    cancelLocalRender,
    fetchRenderStatus,
    playRenderPath,
    revealRenderPath,
    selectExportFolder,
    triggerLocalRender,
  } from '../../lib/editor/api';
  import { modalA11y } from '../../lib/editor/modalA11y';
  import { resolveExportPresetPayload, type UiEncodePreset } from '../../lib/editor/u11Shorts';
  import { buildExportRenderPlan, exportDimensionsForProject, loadSavedEffectRecipes, type ExportSettings } from '../../lib/editor/effectPlan';
  import {
    ASPECT_PRESETS,
    ratioIdFor,
    resolveAspectPreset,
  } from '../../modules/monta-aspect-ratio-icon-popup-ui-prep.mjs';
  import {
    classifyLocalRenderOutcome,
    resolveDiagnosticTarget,
    resolveRenderDiagnosticTarget,
    summarizeExportChecks,
  } from '../../lib/editor/u08Export';
  import { buildAssetDisplayNames, buildClipDisplayNames } from '../../lib/editor/mediaPreview';
  import type {
    JsonClip,
    JsonMediaAsset,
    LocalRenderResponse,
    PreRenderStatusDto,
    RenderJobStatusDto,
  } from '../../lib/editor/types';
  import type { Language } from '../../lib/i18n';

  interface Props {
    open: boolean;
    preRenderGate: PreRenderStatusDto;
    defaultOutDir?: string;
    projectId: string;
    projectName?: string;
    assets?: JsonMediaAsset[];
    projectFps?: number;
    sequenceKind?: 'mv' | 'shorts';
    projectAspect?: string;
    projectWidth?: number;
    projectHeight?: number;
    clips?: JsonClip[];
    weddingGate?: { blocked: boolean; reasons: string[]; summary: string; loudness: { integratedLufs: number; truePeakDbtp: number } | null } | null;
    onWeddingExport?: () => Promise<void>;
    subtitleCount?: number;
    range?: { startFrame: number; endFrame: number } | null;
    language?: Language;
    onClose: () => void;
    onRendered?: (resp: LocalRenderResponse) => void;
    onJumpToDiagnostic?: (frame: number, clipId: string | null) => void;
  }

  let {
    open,
    preRenderGate,
    defaultOutDir = '',
    projectId: _projectId = '',
    projectName = '',
    assets = [],
    projectFps = 30,
    sequenceKind = 'mv',
    projectAspect = '16:9',
    projectWidth = 1920,
    projectHeight = 1080,
    clips = [],
    weddingGate = null,
    onWeddingExport,
    subtitleCount = 0,
    range = null,
    language = 'ko',
    onClose,
    onRendered,
    onJumpToDiagnostic,
  }: Props = $props();

  const TEXT = {
    ja: {
      title: 'ローカル書き出し',
      close: '閉じる',
      clipNone: 'クリップなし',
      gateReady: '書き出し準備完了',
      gateBlocked: '書き出しブロック',
      gateReadyNote: 'すべての事前チェックに合格しました。',
      gateEmptyNote: 'タイムラインにクリップがないため書き出せません。',
      moveToProblem: '問題位置へ移動',
      noLocationLong: '位置情報なし — タイムラインで対象アセット/ロックを直接確認してください',
      noLocationShort: '位置情報なし —',
      runningHead: '書き出し・検証を実行中…',
      cancelRequesting: 'キャンセル要求中…',
      cancelHint: 'キャンセルボタンで中断できます。',
      rangeShort: '範囲',
      cancelledTitle: '書き出しをキャンセルしました。',
      cancelledBody: '同じ設定で再実行できます。',
      failureTitle: '書き出し失敗',
      settingsTitle: '書き出し設定',
      settingsSub: '形式・比率・解像度・フレームレートがレンダー結果にそのまま適用されます。',
      estimatePrefix: '推定',
      estimateSuffix: 'MB/分',
      formatLabel: 'ファイル形式',
      formatGif: 'GIF（短い区間）',
      aspectLabel: '画面比率',
      aspect169: '16:9 横',
      aspect916: '9:16 縦',
      aspect11: '1:1 正方形',
      resLabel: '解像度（長辺）',
      fpsLabel: 'フレームレート',
      fpsProjectSuffix: '（プロジェクト）',
      bitrateLabel: 'ビットレート (Mbps)',
      folderLabel: '出力フォルダ',
      folderPlaceholder: '既定の renders ディレクトリを使用',
      selecting: '選択中…',
      selectFolder: 'フォルダ選択',
      gifNote: 'GIF 計画: 最大30秒 · 960×960 · 50fps · 25MB、2パスパレット (scripts/gif-export)',
      advancedTitle: '詳細 QA オプション',
      advancedHint: '比較モード · プリセット · 検証項目',
      compareModeLabel: '比較モード',
      compareSw: '精密比較 (SwBitExact · ビット一致)',
      compareHw: 'ハードウェア加速比較 (HwDecodeExact)',
      presetLabel: 'エンコードプリセット',
      presetMedium: '標準品質 (medium)',
      presetVeryfast: '高速 (veryfast)',
      presetShorts: 'ショート 1080×1920 (30fps)',
      dualVerify: 'A/B 二重検証',
      comparePreview: 'プレビュー↔出力 カット境界対照',
      verifyReplay: 'レシピ再実行検証',
      resultKicker: '書き出し完了',
      resultTitle: '書き出し完了',
      outputFile: '出力ファイル',
      playing: '再生中…',
      play: '再生',
      opening: '開いています…',
      reveal: 'フォルダを開く',
      copyPath: 'パスをコピー',
      changeSettings: '設定を変更',
      frames: 'フレーム',
      audioSamples: 'オーディオサンプル',
      pcmMaxDiff: 'PCM 最大差',
      abMatch: 'A/B 一致',
      replayMatch: 'リプレイ一致',
      cutBoundary: 'カット境界',
      checksTitle: '書き出し自動検査サマリー',
      statusPass: 'PASS',
      statusFail: 'FAIL',
      statusHuman: '人による確認',
      statusUnknown: '未実行',
      qaLog: 'QA 詳細ログ',
      blockHintEmpty: 'タイムラインにクリップがないため書き出せません。',
      blockHintBlocked: 'Pre-Render Gate がブロック中のため書き出しは無効です。',
      cancel: '閉じる',
      cancelBusy: 'キャンセル中…',
      cancelRender: '書き出しキャンセル',
      retry: '再試行',
      rerun: '再書き出し',
      runExport: '書き出し実行',
      exporting: '書き出し中',
      done: '書き出し完了',
      failed: '書き出し失敗',
      cancelled: '書き出しキャンセル',
      noClips: 'クリップなし',
      ready: '書き出し準備完了',
      blocked: '書き出しブロック',
      rangePrefix: '選択範囲を書き出し:',
      framesUnit: 'フレーム',
    },
    ko: {
      title: '로컬 출력',
      close: '닫기',
      clipNone: '클립 없음',
      gateReady: '출력 준비 완료',
      gateBlocked: '출력 차단',
      gateReadyNote: '모든 사전 검사를 통과했습니다.',
      gateEmptyNote: '타임라인에 클립이 없어 출력할 수 없습니다.',
      moveToProblem: '문제 위치로 이동',
      noLocationLong: '위치 정보 없음 — 타임라인에서 해당 자산/잠금을 직접 확인하세요',
      noLocationShort: '위치 정보 없음 —',
      runningHead: '출력·검증 실행 중…',
      cancelRequesting: '취소 요청 중…',
      cancelHint: '취소 버튼으로 중단할 수 있습니다.',
      rangeShort: '구간',
      cancelledTitle: '출력이 취소되었습니다.',
      cancelledBody: '같은 설정으로 다시 실행할 수 있습니다.',
      failureTitle: '출력 실패',
      settingsTitle: '출력 설정',
      settingsSub: '형식 · 비율 · 해상도 · 프레임레이트가 렌더 결과에 그대로 적용됩니다.',
      estimatePrefix: '예상 약',
      estimateSuffix: 'MB/분',
      formatLabel: '파일 형식',
      formatGif: 'GIF (짧은 구간)',
      aspectLabel: '화면 비율',
      aspect169: '16:9 가로',
      aspect916: '9:16 세로',
      aspect11: '1:1 정사각',
      resLabel: '해상도 (긴 변)',
      fpsLabel: '프레임레이트',
      fpsProjectSuffix: '(프로젝트)',
      bitrateLabel: '비트레이트 (Mbps)',
      folderLabel: '출력 폴더',
      folderPlaceholder: '기본 renders 디렉터리 사용',
      selecting: '선택 중…',
      selectFolder: '폴더 선택',
      gifNote: 'GIF 계획: 최대 30초 · 960×960 · 50fps · 25MB, 2패스 팔레트 (scripts/gif-export)',
      advancedTitle: '고급 QA 옵션',
      advancedHint: '비교 모드 · 프리셋 · 검증 항목',
      compareModeLabel: '비교 모드',
      compareSw: '정밀 비교 (SwBitExact · 비트 동일)',
      compareHw: '하드웨어 가속 비교 (HwDecodeExact)',
      presetLabel: '인코드 프리셋',
      presetMedium: '표준 품질 (medium)',
      presetVeryfast: '빠르게 (veryfast)',
      presetShorts: '쇼츠 1080×1920 (30fps)',
      dualVerify: 'A/B 이중 검증',
      comparePreview: '프리뷰↔출력 컷 경계 대조',
      verifyReplay: '레시피 재실행 검증',
      resultKicker: '출력 완료',
      resultTitle: '출력 완료',
      outputFile: '출력 파일',
      playing: '재생 중…',
      play: '재생',
      opening: '여는 중…',
      reveal: '폴더 열기',
      copyPath: '경로 복사',
      changeSettings: '설정 변경',
      frames: '프레임',
      audioSamples: '오디오 샘플',
      pcmMaxDiff: 'PCM 최대차',
      abMatch: 'A/B 일치',
      replayMatch: '리플레이 일치',
      cutBoundary: '컷 경계',
      checksTitle: '출력 자동 검사 요약',
      statusPass: 'PASS',
      statusFail: 'FAIL',
      statusHuman: '사람 확인',
      statusUnknown: '미실행',
      qaLog: 'QA 상세 로그',
      blockHintEmpty: '타임라인에 클립이 없어 출력할 수 없습니다.',
      blockHintBlocked: 'Pre-Render Gate 차단 상태에서는 출력이 비활성화됩니다.',
      cancel: '닫기',
      cancelBusy: '취소 중…',
      cancelRender: '출력 취소',
      retry: '다시 시도',
      rerun: '다시 출력',
      runExport: '출력 실행',
      exporting: '출력 중',
      done: '출력 완료',
      failed: '출력 실패',
      cancelled: '출력 취소',
      noClips: '클립 없음',
      ready: '출력 준비 완료',
      blocked: '출력 차단',
      rangePrefix: '선택 구간 출력:',
      framesUnit: '프레임',
    },
    en: {
      title: 'Local Export',
      close: 'Close',
      clipNone: 'No clips',
      gateReady: 'Ready to export',
      gateBlocked: 'Export blocked',
      gateReadyNote: 'All pre-render checks passed.',
      gateEmptyNote: 'No clips on the timeline, so export is unavailable.',
      moveToProblem: 'Jump to problem',
      noLocationLong: 'No location info — check the asset/lock directly on the timeline',
      noLocationShort: 'No location info —',
      runningHead: 'Rendering and verifying…',
      cancelRequesting: 'Cancelling…',
      cancelHint: 'You can stop with the cancel button.',
      rangeShort: 'Range',
      cancelledTitle: 'Export cancelled.',
      cancelledBody: 'You can run again with the same settings.',
      failureTitle: 'Export failed',
      settingsTitle: 'Export settings',
      settingsSub: 'Format, aspect, resolution and frame rate are applied to the render.',
      estimatePrefix: 'Est.',
      estimateSuffix: 'MB/min',
      formatLabel: 'File format',
      formatGif: 'GIF (short range)',
      aspectLabel: 'Aspect ratio',
      aspect169: '16:9 Landscape',
      aspect916: '9:16 Vertical',
      aspect11: '1:1 Square',
      resLabel: 'Resolution (long edge)',
      fpsLabel: 'Frame rate',
      fpsProjectSuffix: '(project)',
      bitrateLabel: 'Bitrate (Mbps)',
      folderLabel: 'Output folder',
      folderPlaceholder: 'Use default renders directory',
      selecting: 'Selecting…',
      selectFolder: 'Choose folder',
      gifNote: 'GIF plan: max 30s · 960×960 · 50fps · 25MB, 2-pass palette (scripts/gif-export)',
      advancedTitle: 'Advanced QA options',
      advancedHint: 'Compare mode · preset · verification',
      compareModeLabel: 'Compare mode',
      compareSw: 'Precise compare (SwBitExact · bit exact)',
      compareHw: 'Hardware accelerated compare (HwDecodeExact)',
      presetLabel: 'Encode preset',
      presetMedium: 'Standard quality (medium)',
      presetVeryfast: 'Fast (veryfast)',
      presetShorts: 'Shorts 1080×1920 (30fps)',
      dualVerify: 'A/B dual verification',
      comparePreview: 'Preview↔output cut boundary compare',
      verifyReplay: 'Recipe replay verification',
      resultKicker: 'Export complete',
      resultTitle: 'Export complete',
      outputFile: 'Output file',
      playing: 'Playing…',
      play: 'Play',
      opening: 'Opening…',
      reveal: 'Open folder',
      copyPath: 'Copy path',
      changeSettings: 'Change settings',
      frames: 'Frames',
      audioSamples: 'Audio samples',
      pcmMaxDiff: 'PCM max diff',
      abMatch: 'A/B match',
      replayMatch: 'Replay match',
      cutBoundary: 'Cut boundary',
      checksTitle: 'Automatic export checks',
      statusPass: 'PASS',
      statusFail: 'FAIL',
      statusHuman: 'Human check',
      statusUnknown: 'Not run',
      qaLog: 'QA detailed log',
      blockHintEmpty: 'No clips on the timeline, so export is unavailable.',
      blockHintBlocked: 'Export is disabled while the Pre-Render Gate is blocked.',
      cancel: 'Close',
      cancelBusy: 'Cancelling…',
      cancelRender: 'Cancel export',
      retry: 'Retry',
      rerun: 'Export again',
      runExport: 'Run export',
      exporting: 'Exporting',
      done: 'Export complete',
      failed: 'Export failed',
      cancelled: 'Export cancelled',
      noClips: 'No clips',
      ready: 'Ready to export',
      blocked: 'Export blocked',
      rangePrefix: 'Export selected range:',
      framesUnit: 'frames',
    },
  } as const;
  const T = $derived(language === 'en' ? TEXT.en : TEXT.ko);
  const TX = $derived(language === 'ja' ? TEXT.ja : T);
  function tr(ko: string, en: string, jaText: string) {
    return language === 'ja' ? jaText : language === 'en' ? en : ko;
  }

  const assetDisplayNames = $derived(buildAssetDisplayNames(assets));
  const clipDisplayNames = $derived(buildClipDisplayNames(clips, assets));
  const diagnosticDisplay = {
    clipLabel: (clip: JsonClip, index: number) =>
      clipDisplayNames.get(clip.clip_id) ?? (index >= 0 ? `클립 ${index + 1}` : '클립'),
    assetLabel: (assetId: string) => assetDisplayNames.get(assetId) ?? tr('자산', 'Asset', 'アセット'),
  };

  let compareMode = $state<'sw-bitexact' | 'hw-decode-exact'>('sw-bitexact');
  let preset = $state<UiEncodePreset>('medium');
  let outDir = $state('');
  let dualVerify = $state(true);
  let comparePreview = $state(true);
  let verifyReplay = $state(true);
  let exportFormat = $state<ExportSettings['format']>('mp4');
  let exportAspect = $state<ExportSettings['aspect']>('16:9');
  let exportBase = $state(1920);
  function projectAspectId(): string {
    const raw = typeof projectAspect === 'string' ? projectAspect.trim() : '';
    if (raw) {
      try { return resolveAspectPreset(raw).id; } catch { /* fall through to pixels */ }
    }
    if (Number.isFinite(projectWidth) && Number.isFinite(projectHeight) && projectWidth > 0 && projectHeight > 0) {
      return ratioIdFor(projectWidth, projectHeight);
    }
    return '16:9';
  }
  let exportFps = $state(30);
  let exportBitrate = $state(16);
  const exportDims = $derived(exportDimensionsForProject(exportAspect, exportBase, projectAspectId(), projectWidth, projectHeight));
  const exportBaseOptions = $derived(
    [...new Set([exportBase, 3840, 2560, 1920, 1280, 854])]
      .filter((n) => Number.isFinite(n) && n >= 144)
      .sort((a, b) => b - a),
  );
  const hasClips = $derived(clips.length > 0);
  const weddingMode = $derived(weddingGate !== null);
  const exportReady = $derived(weddingMode ? !weddingGate!.blocked && hasClips : preRenderGate.ok && hasClips);
  const gateStateLabel = $derived(preRenderGate.ok ? 'PASS' : 'BLOCKED');
  const gateState = $derived(hasClips ? gateStateLabel : 'EMPTY');

  let running = $state(false);
  let renderRunId = 0;
  let cancelBusy = $state(false);
  let cancelError = $state<string | null>(null);
  let jobStatus = $state<RenderJobStatusDto | null>(null);
  let result = $state<LocalRenderResponse | null>(null);
  let httpStatus = $state<number | null>(null);
  let errText = $state<string | null>(null);
  let renderState = $state<'idle' | 'running' | 'success' | 'failure' | 'cancelled'>('idle');
  let lastSubmittedSummary = $state('');
  let actionBusy = $state<string | null>(null);
  let actionFeedback = $state<string | null>(null);
  let folderBusy = $state(false);
  let weddingExportComplete = $state(false);

  const projectFpsRounded = $derived(
    Number.isFinite(projectFps) && projectFps > 0 ? Math.max(1, Math.round(projectFps)) : 30,
  );
  const fpsOptions = $derived(
    [...new Set([24, 30, 60, projectFpsRounded])].sort((a, b) => a - b),
  );

  // Persist export settings across sessions (scripts/output-format serialize).
  let settingsRestored = $state(false);
  $effect(() => {
    if (!settingsRestored) {
      settingsRestored = true;
      try {
        const saved = JSON.parse(localStorage.getItem('montacut-export-settings') ?? 'null');
        if (saved) {
          if (['mp4', 'mov', 'gif'].includes(saved.format)) exportFormat = saved.format;
          if (ASPECT_PRESETS.some((p) => p.id === saved.aspect)) exportAspect = saved.aspect;
          if (saved.base) exportBase = saved.base;
          if (saved.fps) exportFps = saved.fps;
          if (saved.bitrate) exportBitrate = saved.bitrate;
        }
      } catch { /* keep defaults */ }
      return;
    }
    try {
      localStorage.setItem('montacut-export-settings', JSON.stringify({
        format: exportFormat, aspect: exportAspect, base: exportBase,
        fps: exportFps, bitrate: exportBitrate,
      }));
    } catch { /* storage unavailable */ }
  });

  let wasOpen = $state(false);
  let lastSyncedProjectFps = $state(0);
  $effect(() => {
    if (open && !wasOpen) {
      if (sequenceKind === 'shorts' && preset === 'medium') {
        preset = 'shorts_1080x1920';
      }
      // Export defaults follow the project's current aspect ratio and pixel size
      // (set from the aspect-ratio popup / saved project).
      exportAspect = projectAspectId();
      const longEdge = Math.max(
        Number.isFinite(projectWidth) ? projectWidth : 0,
        Number.isFinite(projectHeight) ? projectHeight : 0,
      );
      if (longEdge > 0) exportBase = longEdge;
      if (!outDir && defaultOutDir) {
        outDir = `${defaultOutDir.replace(/\/+$/, '')}/renders`;
      }
      // M-07: export FPS follows the project sequence (e.g. 24fps MV) on open.
      exportFps = projectFpsRounded;
      lastSyncedProjectFps = projectFpsRounded;
      actionFeedback = null;
      weddingExportComplete = false;
      if (weddingMode) {
        renderState = 'idle';
        result = null;
      }
    } else if (open && projectFpsRounded !== lastSyncedProjectFps) {
      exportFps = projectFpsRounded;
      lastSyncedProjectFps = projectFpsRounded;
    }
    wasOpen = open;
  });

  async function runLocalRender() {
    if (weddingMode) return;
    if (running || !exportReady) return;
    const runId = ++renderRunId;
    running = true;
    cancelBusy = false;
    cancelError = null;
    actionFeedback = null;
    errText = null;
    result = null;
    httpStatus = null;
    renderState = 'running';

    const effectRecipes = loadSavedEffectRecipes();
    const exportSettings: ExportSettings = {
      format: exportFormat, aspect: exportAspect,
      width: exportDims.width, height: exportDims.height,
      fps: exportFps, bitrateMbps: exportBitrate,
    };
    // Deterministic plan preview (same JSON the engine renders from).
    const renderPlan = buildExportRenderPlan(exportSettings, effectRecipes);
    lastSubmittedSummary = `${exportSettings.format.toUpperCase()} · ${renderPlan.width}×${renderPlan.height} · ${renderPlan.fps}fps · ${exportSettings.bitrateMbps}Mbps`;

    const timer = setInterval(async () => {
      try {
        jobStatus = await fetchRenderStatus();
      } catch {
        // Ignore transient poll errors while render runs
      }
    }, 400);

    try {
      const { status, data } = await triggerLocalRender({
        compare_mode: compareMode,
        preset: resolveExportPresetPayload(preset),
        out_dir: outDir.trim() || undefined,
        dual_verify: dualVerify,
        compare_preview: comparePreview,
        verify_replay: verifyReplay,
        export_settings: {
          format: exportSettings.format, aspect: exportSettings.aspect,
          width: renderPlan.width, height: renderPlan.height,
          fps: renderPlan.fps, bitrate_mbps: exportSettings.bitrateMbps,
        },
        effect_recipes: effectRecipes,
        ...(range
          ? { range_start_frame: range.startFrame, range_end_frame: range.endFrame }
          : {}),
      });
      httpStatus = status;
      result = data;
      const outcome = classifyLocalRenderOutcome(data);
      if (outcome === 'cancelled') {
        renderState = 'cancelled';
        errText = tr('출력이 취소되었습니다.', 'Export cancelled.', '書き出しをキャンセルしました。');
      } else if (outcome === 'failure') {
        renderState = 'failure';
        errText = data.error ?? (data.blocked ? tr('Pre-Render Gate 차단됨 (0 bytes)', 'Blocked by Pre-Render Gate (0 bytes)', 'Pre-Render Gate によりブロック (0 bytes)') : tr('출력 실패', 'Export failed', '書き出し失敗'));
      } else {
        renderState = 'success';
        onRendered?.(data);
      }
    } catch (err) {
      renderState = 'failure';
      errText = err instanceof Error ? err.message : tr('로컬 출력 요청 실패', 'Local export request failed', 'ローカル書き出し要求に失敗');
    } finally {
      clearInterval(timer);
      try {
        jobStatus = await fetchRenderStatus();
      } catch {
        // Ignore final poll error
      }
      running = false;
      cancelBusy = false;
    }
  }

  async function runWeddingExport() {
    if (!weddingMode || running || !exportReady || !onWeddingExport) return;
    running = true;
    renderState = 'running';
    errText = null;
    try {
      await onWeddingExport();
      weddingExportComplete = true;
      lastSubmittedSummary = weddingGate?.summary ?? '';
      renderState = 'success';
    } catch (err) {
      errText = err instanceof Error ? err.message : tr('웨딩 출력 실패', 'Wedding export failed', 'ウェディング書き出し失敗');
      renderState = 'failure';
    } finally {
      running = false;
    }
  }

  async function cancelRender() {
    if (!running || cancelBusy) return;
    const cancelRunId = renderRunId;
    cancelBusy = true;
    cancelError = null;
    try {
      let resp = await cancelLocalRender();
      // The render POST may not have registered on the server yet; wait for Running
      // and retry the cancel so an early accepted request is never dropped.
      for (let attempt = 0; !resp.ok && running && renderRunId === cancelRunId && attempt < 100; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (!running || renderRunId !== cancelRunId) return;
        let status: RenderJobStatusDto | null = null;
        try {
          status = await fetchRenderStatus();
        } catch {
          continue;
        }
        if (!running || renderRunId !== cancelRunId) return;
        if (status.phase === 'running') {
          if (renderRunId !== cancelRunId) return;
          resp = await cancelLocalRender();
          break;
        }
        // A previous render can leave a terminal phase (done/failed/cancelled)
        // until the new render POST registers; keep waiting while this run is active.
      }
      if (renderRunId !== cancelRunId) return;
      if (!resp.ok) {
        if (!running) {
          cancelBusy = false;
          return;
        }
        throw new Error(resp.message || tr('활성 렌더 작업이 없습니다.', 'No active render job.', '実行中の書き出しがありません。'));
      }
    } catch (err) {
      if (renderRunId !== cancelRunId) return;
      cancelBusy = false;
      cancelError = err instanceof Error
        ? err.message
        : tr('취소 요청 실패', 'Cancel request failed', 'キャンセル要求に失敗');
    }
  }

  async function chooseOutFolder() {
    if (folderBusy || running) return;
    folderBusy = true;
    actionFeedback = null;
    try {
      const resp = await selectExportFolder(outDir.trim() || defaultOutDir || undefined);
      if (resp.path) outDir = resp.path;
    } catch (err) {
      actionFeedback = err instanceof Error ? err.message : tr('폴더 선택 실패', 'Folder selection failed', 'フォルダ選択に失敗');
    } finally {
      folderBusy = false;
    }
  }

  async function copyPath(path: string) {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(path);
        copied = true;
      }
    } catch { /* fall back to execCommand below */ }
    if (!copied) {
      try {
        const el = document.createElement('textarea');
        el.value = path;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.focus();
        el.select();
        copied = document.execCommand('copy');
        el.remove();
      } catch { copied = false; }
    }
    actionFeedback = copied ? tr('경로가 복사되었습니다.', 'Path copied.', 'パスをコピーしました。') : tr('경로 복사에 실패했습니다.', 'Failed to copy path.', 'パスのコピーに失敗しました。');
  }

  function changeSettings() {
    if (running) return;
    renderState = 'idle';
    result = null;
    errText = null;
    actionFeedback = null;
  }

  async function copyResultPath() {
    if (!result) return;
    await copyPath(result.run_a_mp4 || result.out_dir);
  }

  async function runPostAction(kind: 'reveal' | 'play') {
    const resp = result;
    if (!resp || actionBusy) return;
    const target = kind === 'reveal' ? (resp.run_a_mp4 || resp.out_dir) : resp.run_a_mp4;
    if (!target) return;
    actionBusy = kind;
    actionFeedback = null;
    try {
      const out = kind === 'reveal' ? await revealRenderPath(target) : await playRenderPath(target);
      if (out.ok) {
        actionFeedback = kind === 'reveal' ? tr('폴더를 열었습니다.', 'Folder opened.', 'フォルダを開きました。') : tr('출력 파일을 재생했습니다.', 'Output file playback started.', '出力ファイルの再生を開始しました。');
      } else {
        actionFeedback = out.message ?? (kind === 'reveal' ? tr('폴더 열기 실패', 'Failed to open folder', 'フォルダを開けませんでした') : tr('재생 실패', 'Playback failed', '再生に失敗'));
      }
    } catch (err) {
      actionFeedback = err instanceof Error ? err.message : tr('작업 실패', 'Action failed', '操作に失敗');
    } finally {
      actionBusy = null;
    }
  }

  const stateLabel = $derived(
    renderState === 'running'
      ? TX.exporting
      : renderState === 'success'
        ? TX.done
        : renderState === 'failure'
          ? TX.failed
          : renderState === 'cancelled'
            ? TX.cancelled
            : !hasClips
              ? TX.noClips
              : preRenderGate.ok
                ? TX.ready
                : TX.blocked,
  );
  const stateTone = $derived(
    renderState === 'success'
      ? 'ok'
      : renderState === 'failure'
        ? 'danger'
        : renderState === 'cancelled'
          ? 'muted'
          : renderState === 'running'
            ? 'amber'
            : !hasClips
              ? 'muted'
              : preRenderGate.ok
                ? 'ok'
                : 'danger',
  );
  const outputFileName = $derived(result?.run_a_mp4 ? result.run_a_mp4.split('/').pop() ?? result.run_a_mp4 : '');
</script>

{#if open}
  <div class="modal-backdrop" role="presentation">
    <div
      class="export-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      use:modalA11y={{ onEscape: onClose }}
      data-testid="export-modal"
      data-render-state={renderState}
    >
      <header class="modal-head">
        <div class="head-title">
          <span class="eyebrow">LOCAL EXPORT</span>
          <h3 id="export-modal-title">
            {TX.title} <span class="modal-sub">{projectName || tr('프로젝트', 'Project', 'プロジェクト')}</span>
          </h3>
        </div>
        <div class="head-right">
          <span class="state-badge {stateTone}" data-testid="export-state-badge" data-state={renderState}>
            {stateLabel}
          </span>
          <button type="button" class="ghost-btn close-btn" onclick={onClose} disabled={running}>{TX.close}</button>
        </div>
      </header>

      <div class="modal-body" data-testid="export-modal-body">
        {#if range}
          <div class="range-export-note" data-testid="export-range-note">
            {TX.rangePrefix} <strong>F:{range.startFrame} → F:{range.endFrame}</strong>
            ({range.endFrame - range.startFrame}{language === 'ko' ? TX.framesUnit : ` ${TX.framesUnit}`})
          </div>
        {/if}

        {#if renderState !== 'success'}
        <section class="gate-box" class:blocked={!exportReady} data-gate-state={weddingMode ? (weddingGate?.blocked ? 'BLOCKED' : 'READY') : gateState}>
          <div class="gate-title">
            <span class="gate-dot"></span>
            <strong>{#if weddingMode}{weddingGate?.blocked ? tr('W4 출력 차단', 'W4 export blocked', 'W4 書き出しブロック') : tr('웨딩 출력 준비 완료', 'Wedding export ready', 'ウェディング書き出し準備完了')}{:else}{hasClips ? (preRenderGate.ok ? TX.gateReady : TX.gateBlocked) : TX.clipNone}{/if}</strong>
            <span class="gate-note">{#if weddingMode}{hasClips ? (weddingGate?.blocked ? tr('W4 출력 게이트를 통과하지 못했습니다.', 'W4 export gate was not passed.', 'W4 書き出しゲートを通過できませんでした。') : tr('W4 프리체크를 통과했습니다.', 'W4 precheck passed.', 'W4 プリチェックに合格しました。')) : TX.gateEmptyNote}{:else}{!hasClips ? TX.gateEmptyNote : preRenderGate.ok ? TX.gateReadyNote : preRenderGate.note}{/if}</span>
          </div>
          {#if weddingMode && weddingGate?.blocked}
            <ul class="diag-list" data-testid="wedding-export-gate-reasons">
              {#each weddingGate.reasons as reason, idx (`w4-reason-${idx}`)}<li>{reason}</li>{/each}
            </ul>
          {:else if !weddingMode && preRenderGate.diagnostics.length > 0}
            <ul class="diag-list">
              {#each preRenderGate.diagnostics as d, idx (`diag-${idx}`)}
                {@const target = resolveDiagnosticTarget(d, clips, diagnosticDisplay)}
                <li>
                  <code>{d.diagnostic.primary_code}</code>
                  {#if d.detail.asset_id}<span>({tr('자산', 'Asset', 'アセット')}: {assetDisplayNames.get(d.detail.asset_id) ?? tr('자산', 'Asset', 'アセット')})</span>{/if}
                  {#if d.detail.suggested_resolutions.length > 0}
                    — {d.detail.suggested_resolutions.join('; ')}
                  {/if}
                  {#if target.hasLocation && target.frame !== null}
                    <button
                      type="button"
                      class="diag-jump-btn"
                      data-testid="diag-jump-btn"
                      data-frame={target.frame}
                      data-clip-id={target.clipId ?? ''}
                      onclick={() => onJumpToDiagnostic?.(target.frame ?? 0, target.clipId)}
                    >
                      {TX.moveToProblem} ({target.label})
                    </button>
                  {:else}
                    <span class="diag-no-location" data-testid="diag-no-location">
                      {TX.noLocationLong} — {target.label}
                    </span>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        </section>

        {#if renderState === 'running'}
          <section class="progress-box" role="status" data-testid="export-progress">
            <div class="progress-head">
              <strong>{TX.runningHead}</strong>
              <span class="progress-elapsed">{jobStatus?.elapsed_ms ?? 0}ms</span>
            </div>
            <div class="progress-track"><div class="progress-fill"></div></div>
            <div class="progress-meta">
              {lastSubmittedSummary}
              {#if range} · {TX.rangeShort} F:{range.startFrame}–F:{range.endFrame}{/if}
              · {cancelBusy ? TX.cancelRequesting : TX.cancelHint}
            </div>
            {#if cancelError}
              <div class="cancel-error" role="alert" data-testid="export-cancel-error">{cancelError}</div>
            {/if}
          </section>
        {/if}

        {#if renderState === 'cancelled'}
          <section class="state-card cancelled" role="status" data-testid="export-cancelled-card">
            <strong>{TX.cancelledTitle}</strong>
            <span>{TX.cancelledBody}</span>
          </section>
        {/if}

        {#if renderState === 'failure'}
          <section class="error-box" role="alert" data-testid="export-failure-card">
            <div class="error-head">
              <strong>{TX.failureTitle}</strong>
              <span>HTTP {httpStatus ?? '-'}{errText ? ` · ${errText}` : ''}</span>
            </div>
            {#if result?.diagnostics && result.diagnostics.length > 0}
              <ul>
                {#each result.diagnostics as diag, i (`rdiag-${i}`)}
                  {@const target = resolveRenderDiagnosticTarget(diag, clips, diagnosticDisplay)}
                  <li>
                    <code>{diag.code}</code> {diag.message}
                    {#if target.hasLocation && target.frame !== null}
                      <button
                        type="button"
                        class="diag-jump-btn"
                        data-testid="diag-jump-btn"
                        data-frame={target.frame}
                        data-clip-id={target.clipId ?? ''}
                        onclick={() => onJumpToDiagnostic?.(target.frame ?? 0, target.clipId)}
                      >
                        {TX.moveToProblem} ({target.label})
                      </button>
                    {:else}
                      <span class="diag-no-location" data-testid="diag-no-location">
                        {TX.noLocationShort} {target.label}
                      </span>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/if}

        {#if weddingMode}
          <section class="panel settings-panel" data-testid="wedding-export-preset">
            <div class="section-head"><div><h4>{tr('잠금 웨딩 프리셋', 'Locked wedding preset', '固定ウェディングプリセット')}</h4></div></div>
            <p class="section-sub">{weddingGate?.summary}</p>
          </section>
        {:else}
        <section class="panel settings-panel">
          <div class="section-head">
            <div>
              <h4>{TX.settingsTitle}</h4>
              <p class="section-sub">{TX.settingsSub}</p>
            </div>
            <div class="settings-summary" data-testid="export-settings-summary">
              {exportFormat.toUpperCase()} · {exportDims.width}×{exportDims.height} · {exportFps}fps · {exportBitrate}Mbps
              <span data-testid="export-size-estimate">{TX.estimatePrefix} {((exportBitrate * 60) / 8).toFixed(1)}{TX.estimateSuffix}</span>
            </div>
          </div>

          <div class="form-grid" data-testid="export-settings">
            <label><span>{TX.formatLabel}</span>
              <select bind:value={exportFormat} disabled={running}>
                <option value="mp4">MP4</option><option value="mov">MOV</option><option value="gif">{TX.formatGif}</option>
              </select></label>
            <label><span>{TX.aspectLabel}</span>
              <select bind:value={exportAspect} disabled={running} data-testid="export-aspect-select">
                {#each ASPECT_PRESETS as p (p.id)}
                  <option value={p.id}>{language === 'ja' ? p.labelJa : language === 'en' ? p.labelEn : p.labelKo}</option>
                {/each}
              </select></label>
            <label><span>{TX.resLabel}</span>
              <select bind:value={exportBase} disabled={running} data-testid="export-base-select">
                {#each exportBaseOptions as baseOpt}
                  <option value={baseOpt}>{baseOpt}{baseOpt === 3840 ? ' (4K)' : baseOpt === 2560 ? ' (QHD)' : baseOpt === 1920 ? ' (FHD)' : baseOpt === 1280 ? ' (HD)' : ''}</option>
                {/each}
              </select></label>
            <label>
              <span>{TX.fpsLabel} <em class="sync-hint" data-testid="export-fps-project-hint">{#if language === 'ja'}プロジェクト {projectFpsRounded}fps 連動{:else if language === 'en'}Project {projectFpsRounded}fps sync{:else}프로젝트 {projectFpsRounded}fps 연동{/if}</em></span>
              <select bind:value={exportFps} disabled={running} data-testid="export-fps-select">
                {#each fpsOptions as fps}
                  <option value={fps}>{fps}fps{fps === projectFpsRounded ? ` ${TX.fpsProjectSuffix}` : ''}</option>
                {/each}
              </select>
            </label>
            <label><span>{TX.bitrateLabel}</span>
              <input type="number" min="1" max="200" bind:value={exportBitrate} disabled={running} /></label>
            <label class="full-span">
              <span>{TX.folderLabel}</span>
              <div class="folder-row">
                <input type="text" bind:value={outDir} disabled={running} placeholder={TX.folderPlaceholder} />
                <button
                  type="button"
                  class="secondary-btn"
                  onclick={chooseOutFolder}
                  disabled={running || folderBusy}
                  data-testid="export-folder-select-btn"
                >{folderBusy ? TX.selecting : TX.selectFolder}</button>
              </div>
            </label>
          </div>
          {#if exportFormat === 'gif'}
            <div class="gif-note" data-testid="gif-export-note">{TX.gifNote}</div>
          {/if}
        </section>
        {/if}
        {/if}

        {#if renderState !== 'success' && !weddingMode}
        <details class="advanced-qa panel" data-testid="export-advanced-qa">
          <summary>
            <span>{TX.advancedTitle}</span>
            <span class="qa-summary-hint">{TX.advancedHint}</span>
          </summary>
          <div class="advanced-body">
            <div class="form-grid qa-grid">
              <label>
                <span>{TX.compareModeLabel}</span>
                <select bind:value={compareMode} disabled={running}>
                  <option value="sw-bitexact">{TX.compareSw}</option>
                  <option value="hw-decode-exact">{TX.compareHw}</option>
                </select>
              </label>
              <label>
                <span>{TX.presetLabel}</span>
                <select bind:value={preset} disabled={running}>
                  <option value="medium">{TX.presetMedium}</option>
                  <option value="veryfast">{TX.presetVeryfast}</option>
                  <option value="shorts_1080x1920">{TX.presetShorts}</option>
                </select>
              </label>
            </div>
            <div class="checks-row">
              <label><input type="checkbox" bind:checked={dualVerify} disabled={running} /> {TX.dualVerify}</label>
              <label><input type="checkbox" bind:checked={comparePreview} disabled={running} /> {TX.comparePreview}</label>
              <label><input type="checkbox" bind:checked={verifyReplay} disabled={running} /> {TX.verifyReplay}</label>
            </div>
          </div>
        </details>
        {/if}

        {#if (weddingMode ? weddingExportComplete : result !== null) && renderState === 'success'}
          <section class="result-card ok" data-testid="export-result-card">
            {#if weddingMode}
              <div class="result-head">
                <div><span class="result-kicker">W4</span><strong class="result-title">{tr('출력 완료', 'Export complete', '書き出し完了')}</strong></div>
              </div>
              <div class="result-summary">
                <div class="summary-main">
                  <span class="summary-label">{tr('출력 프리셋', 'Export preset', '書き出しプリセット')}</span>
                  <span class="summary-sub">{weddingGate?.summary}</span>
                  <span class="summary-sub" data-testid="wedding-export-loudness">{#if weddingGate?.loudness}I {weddingGate.loudness.integratedLufs.toFixed(1)} LUFS · TP {weddingGate.loudness.truePeakDbtp.toFixed(1)} dBTP{:else}{tr('라우드니스 측정 리포트 없음', 'No loudness report', 'ラウドネス測定レポートなし')}{/if}</span>
                </div>
              </div>
            {:else if result}
            <div class="result-head">
              <div>
                <span class="result-kicker">{TX.resultKicker}</span>
                <strong class="result-title">{weddingMode ? tr('출력 완료', 'Export complete', '書き出し完了') : TX.resultTitle}</strong>
              </div>
              {#if !weddingMode}<div class="result-meta">
                <span>mode={result.compare_mode}</span>
                <span>elapsed={result.elapsed_ms}ms</span>
              </div>{/if}
            </div>

            <div class="result-summary">
              <div class="summary-main">
                <span class="summary-label">{TX.outputFile}</span>
                {#if !weddingMode}<code class="output-path" data-testid="export-output-path">{result?.run_a_mp4 || result?.out_dir}</code>{/if}
                <span class="summary-sub">{#if weddingMode}{weddingGate?.summary}{:else}{lastSubmittedSummary}{outputFileName ? ` · ${outputFileName}` : ''}{/if}</span>
                {#if weddingMode}<span class="summary-sub" data-testid="wedding-export-loudness">{#if weddingGate?.loudness}I {weddingGate.loudness.integratedLufs.toFixed(1)} LUFS · TP {weddingGate.loudness.truePeakDbtp.toFixed(1)} dBTP{:else}{tr('라우드니스 측정 리포트 없음', 'No loudness report', 'ラウドネス測定レポートなし')}{/if}</span>{/if}
              </div>
              <div class="result-actions" data-testid="export-result-actions">
                <button
                  type="button"
                  class="primary-btn"
                  onclick={() => runPostAction('play')}
                  disabled={actionBusy !== null}
                  data-testid="export-result-play-btn"
                >{actionBusy === 'play' ? TX.playing : TX.play}</button>
                <button
                  type="button"
                  class="secondary-btn"
                  onclick={() => runPostAction('reveal')}
                  disabled={actionBusy !== null}
                  data-testid="export-result-reveal-btn"
                >{actionBusy === 'reveal' ? TX.opening : TX.reveal}</button>
                <button
                  type="button"
                  class="secondary-btn"
                  onclick={copyResultPath}
                  data-testid="export-result-copy-btn"
                >{TX.copyPath}</button>
                <button
                  type="button"
                  class="ghost-btn"
                  onclick={changeSettings}
                  data-testid="export-change-settings-btn"
                >{TX.changeSettings}</button>
              </div>
            </div>
            {#if actionFeedback}
              <div class="action-feedback" role="status" data-testid="export-action-feedback">{actionFeedback}</div>
            {/if}

            <div class="result-metrics">
              <div><span>{TX.frames}</span><code>{result.nb_frames ?? '-'}</code></div>
            </div>

            <details class="qa-details" data-testid="export-result-qa-details">
              <summary>{TX.qaLog}</summary>
              <div class="export-checks" data-testid="export-check-summary">
                <strong>{TX.checksTitle}</strong>
                {#each summarizeExportChecks(result, { subtitleCount, language }) as row (row.key)}
                  <div class="check-row" data-check-key={row.key} data-check-status={row.status}>
                    <span class="check-status {row.status}">
                      {row.status === 'pass'
                        ? TX.statusPass
                        : row.status === 'fail'
                          ? TX.statusFail
                          : row.status === 'human'
                            ? TX.statusHuman
                            : TX.statusUnknown}
                    </span>
                    <span class="check-label">{row.label}</span>
                    <span class="check-detail">{row.detail}</span>
                  </div>
                {/each}
              </div>
              <div class="result-metrics">
                <div><span>{TX.pcmMaxDiff}</span><code>{result.master_pcm_max_abs_diff ?? '-'}</code></div>
                <div><span>{TX.abMatch}</span><code>{String(result.mp4_bytes_equal ?? '-')}</code></div>
                <div><span>{TX.replayMatch}</span><code>{String(result.replay_matches_run_a ?? '-')}</code></div>
                <div><span>{TX.cutBoundary}</span><code>{result.preview_vs_output ? `${result.preview_vs_output.all_zero_frame_aligned} (max=${result.preview_vs_output.max_offset_frames}f, cuts=${result.preview_vs_output.checked_boundaries})` : '-'}</code></div>
              </div>
              <div class="paths-box">
                <div><span>recipe_hash</span><code>{result.recipe_hash}</code></div>
                <div><span>output_sha256</span><code>{result.mp4_sha256}</code></div>
                <div><span>wav_sha256</span><code>{result.wav_sha256}</code></div>
                <div><span>run_a_wav</span><code>{result.run_a_wav}</code></div>
                <div><span>recipe_path</span><code>{result.recipe_path}</code></div>
                <div><span>wav_bytes_equal</span><code>{String(result.wav_bytes_equal ?? '-')}</code></div>
                <div><span>framemd5_equal</span><code>{String(result.decoded_video_framemd5_equal ?? '-')}</code></div>
                <div><span>audio_pcm_equal</span><code>{String(result.decoded_audio_pcm_equal ?? '-')}</code></div>
              </div>
            </details>
            {/if}
          </section>
        {/if}

        {#if !exportReady && renderState === 'idle'}
          <div class="block-hint">{#if !hasClips}{TX.blockHintEmpty}{:else if weddingMode}{weddingGate?.reasons.join(' · ')}{:else}{TX.blockHintBlocked}{/if}</div>
        {/if}
      </div>

      <footer class="modal-footer" data-testid="export-modal-footer">
        <div class="footer-status">
          {#if actionFeedback && renderState !== 'success'}{actionFeedback}{/if}
        </div>
        <div class="footer-actions">
          <button type="button" class="ghost-btn" onclick={onClose} disabled={running}>{TX.cancel}</button>
          {#if renderState === 'running'}
            <button
              type="button"
              class="secondary-btn"
              onclick={cancelRender}
              disabled={weddingMode || cancelBusy}
              data-testid="export-cancel-btn"
            >{cancelBusy ? TX.cancelBusy : cancelError ? tr('취소 다시 시도', 'Retry cancel', 'キャンセル再試行') : TX.cancelRender}</button>
          {:else if renderState === 'failure' || renderState === 'cancelled'}
            <button
              type="button"
              class="primary-btn"
              onclick={() => weddingMode ? runWeddingExport() : runLocalRender()}
              disabled={!exportReady}
              data-testid="export-retry-btn"
            >{TX.retry}</button>
          {:else}
            <button
              type="button"
              class="primary-btn"
              disabled={!exportReady || running}
              onclick={() => weddingMode ? runWeddingExport() : runLocalRender()}
              data-testid="run-local-render-btn"
            >{renderState === 'success' ? TX.rerun : TX.runExport}</button>
          {/if}
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(4, 6, 9, 0.72);
    backdrop-filter: blur(3px);
    display: grid;
    place-items: center;
    padding: 20px;
    z-index: 70;
  }
  .export-modal {
    width: min(900px, 94vw);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--mc-neutral-900, #101317);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: var(--mc-radius-lg, 14px);
    box-shadow: var(--mc-shadow-modal, 0 24px 64px rgba(0, 0, 0, 0.55));
    color: var(--mc-text, #e9edf2);
  }
  .modal-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    padding: 16px 24px;
    border-bottom: 1px solid var(--mc-border, #2e3641);
    background: var(--mc-neutral-850, #15191e);
    flex: 0 0 auto;
  }
  .head-title { display: grid; gap: 2px; min-width: 0; }
  .eyebrow {
    font-size: 10px;
    letter-spacing: 0.14em;
    color: var(--mc-tungsten-amber, #f2a33c);
    font-weight: 700;
  }
  .modal-head h3 { margin: 0; font-size: 17px; letter-spacing: -0.01em; }
  .modal-sub { font-size: 11px; font-weight: 400; color: var(--mc-text-muted, #9aa5b1); margin-left: 8px; }
  .head-right { display: flex; align-items: center; gap: 10px; }
  .state-badge {
    font-size: 11px; font-weight: 700; padding: 4px 9px; border-radius: 999px;
    border: 1px solid var(--mc-border-strong, #3d4856);
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text-muted, #9aa5b1);
    white-space: nowrap;
  }
  .state-badge.ok { border-color: rgba(87, 201, 138, 0.45); background: var(--mc-ok-soft, rgba(87, 201, 138, 0.12)); color: var(--mc-ok, #57c98a); }
  .state-badge.amber { border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45)); background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14)); color: var(--mc-tungsten-amber, #f2a33c); }
  .state-badge.danger { border-color: rgba(239, 107, 107, 0.45); background: var(--mc-danger-soft, rgba(239, 107, 107, 0.12)); color: var(--mc-danger, #ef6b6b); }
  .modal-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 18px 24px 20px;
    display: grid;
    gap: 14px;
    align-content: start;
  }
  .modal-footer {
    flex: 0 0 auto;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 12px 24px;
    border-top: 1px solid var(--mc-border, #2e3641);
    background: var(--mc-neutral-850, #15191e);
  }
  .footer-status { font-size: 12px; color: var(--mc-text-muted, #9aa5b1); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .footer-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-left: auto; }
  .ghost-btn, .secondary-btn, .primary-btn {
    border-radius: var(--mc-radius-sm, 6px);
    padding: 7px 13px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid var(--mc-border-strong, #3d4856);
    background: var(--mc-neutral-800, #1b2027);
    color: var(--mc-text, #e9edf2);
    transition: background 0.12s ease, border-color 0.12s ease;
  }
  .ghost-btn:hover, .secondary-btn:hover { background: var(--mc-neutral-700, #252c35); border-color: var(--mc-border-strong, #3d4856); }
  .primary-btn {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
    font-weight: 700;
  }
  .primary-btn:hover { background: var(--mc-tungsten-amber-hover, #ffb956); border-color: var(--mc-tungsten-amber-hover, #ffb956); }
  .primary-btn:active { background: var(--mc-tungsten-amber-press, #d98a24); }
  button:disabled { opacity: 0.45; cursor: not-allowed; }
  .range-export-note {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border: 1px solid var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    color: var(--mc-text, #e9edf2);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 7px 10px;
    font-size: 12px;
  }
  .panel {
    background: var(--mc-neutral-850, #15191e);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: var(--mc-radius-md, 10px);
    padding: 14px;
  }
  .gate-box {
    background: var(--mc-ok-soft, rgba(87, 201, 138, 0.12));
    border: 1px solid rgba(87, 201, 138, 0.35);
    border-radius: var(--mc-radius-md, 10px);
    padding: 10px 12px;
    font-size: 12px;
  }
  .gate-box.blocked { background: var(--mc-danger-soft, rgba(239, 107, 107, 0.12)); border-color: rgba(239, 107, 107, 0.45); }
  .gate-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .gate-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--mc-ok, #57c98a); }
  .gate-box.blocked .gate-dot { background: var(--mc-danger, #ef6b6b); }
  .gate-note { color: var(--mc-text-muted, #9aa5b1); }
  .diag-list { margin: 6px 0 0; padding-left: 18px; display: grid; gap: 4px; }
  .diag-jump-btn {
    margin-left: 8px;
    background: var(--mc-danger-soft, rgba(239, 107, 107, 0.12));
    color: var(--mc-danger, #ef6b6b);
    border: 1px solid rgba(239, 107, 107, 0.45);
    border-radius: 5px;
    padding: 2px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .diag-no-location { margin-left: 8px; color: var(--mc-text-muted, #9aa5b1); font-size: 11px; }
  .section-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
  .section-head h4 { margin: 0; font-size: 13px; }
  .section-sub { margin: 4px 0 0; font-size: 11px; color: var(--mc-text-muted, #9aa5b1); }
  .settings-summary {
    font-size: 11px; color: var(--mc-tungsten-amber, #f2a33c); text-align: right;
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    border: 1px solid var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    border-radius: 999px; padding: 5px 10px; display: grid; gap: 1px;
  }
  .settings-summary span { color: var(--mc-text-muted, #9aa5b1); font-size: 10px; }
  .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; font-size: 12px; }
  .form-grid label { display: grid; gap: 4px; }
  .form-grid .full-span { grid-column: span 2; }
  .form-grid select, .form-grid input {
    background: var(--mc-neutral-950, #0a0c0f);
    color: var(--mc-text, #e9edf2);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 7px 9px;
    font-size: 12px;
    width: 100%;
  }
  .form-grid select:focus, .form-grid input:focus { border-color: var(--mc-tungsten-amber, #f2a33c); outline: none; }
  .sync-hint { font-style: normal; font-size: 10px; color: var(--mc-tungsten-amber, #f2a33c); margin-left: 6px; }
  .folder-row { display: flex; gap: 8px; }
  .folder-row input { flex: 1; min-width: 0; }
  .folder-row button { white-space: nowrap; }
  .gif-note { margin-top: 8px; font-size: 11px; color: var(--mc-text-muted, #9aa5b1); }
  .advanced-qa { padding: 0; }
  .advanced-qa summary {
    list-style: none; cursor: pointer; padding: 11px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    font-size: 12px; font-weight: 700; color: var(--mc-text, #e9edf2);
  }
  .advanced-qa summary::-webkit-details-marker { display: none; }
  .advanced-qa summary::before { content: '▸'; color: var(--mc-tungsten-amber, #f2a33c); margin-right: 4px; }
  .advanced-qa[open] summary::before { content: '▾'; }
  .qa-summary-hint { font-size: 11px; font-weight: 400; color: var(--mc-text-muted, #9aa5b1); margin-left: auto; }
  .advanced-body { padding: 0 14px 14px; display: grid; gap: 10px; border-top: 1px solid var(--mc-border, #2e3641); padding-top: 12px; }
  .checks-row { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--mc-text, #e9edf2); }
  .checks-row label { display: inline-flex; align-items: center; gap: 6px; }
  .progress-box {
    background: var(--mc-neutral-850, #15191e);
    border: 1px solid var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45));
    border-radius: var(--mc-radius-md, 10px);
    padding: 12px 14px;
    display: grid;
    gap: 8px;
  }
  .progress-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 12px; }
  .progress-elapsed { color: var(--mc-tungsten-amber, #f2a33c); font-variant-numeric: tabular-nums; }
  .progress-track { height: 6px; border-radius: 999px; background: var(--mc-neutral-700, #252c35); overflow: hidden; }
  .progress-fill { width: 40%; height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--mc-tungsten-amber-press, #d98a24), var(--mc-tungsten-amber-hover, #ffb956)); animation: mc-progress 1.2s ease-in-out infinite; }
  @keyframes mc-progress {
    0% { transform: translateX(-110%); }
    100% { transform: translateX(270%); }
  }
  .cancel-error {
    margin-top: 6px;
    color: #ffb4a8;
    font-size: 12px;
  }

  .progress-meta { font-size: 11px; color: var(--mc-text-muted, #9aa5b1); }
  .state-card {
    border-radius: var(--mc-radius-md, 10px); padding: 12px 14px; font-size: 12px; display: grid; gap: 4px;
    background: var(--mc-neutral-850, #15191e); border: 1px solid var(--mc-border, #2e3641);
  }
  .state-card.cancelled { border-color: var(--mc-tungsten-amber-border, rgba(242, 163, 60, 0.45)); }
  .state-card span { color: var(--mc-text-muted, #9aa5b1); }
  .error-box {
    background: var(--mc-danger-soft, rgba(239, 107, 107, 0.12));
    border: 1px solid rgba(239, 107, 107, 0.45);
    border-radius: var(--mc-radius-md, 10px);
    padding: 12px 14px;
    font-size: 12px;
    color: var(--mc-text, #e9edf2);
    display: grid;
    gap: 6px;
  }
  .error-head { display: grid; gap: 2px; }
  .error-head span { color: var(--mc-danger, #ef6b6b); font-size: 11px; }
  .error-box ul { margin: 0; padding-left: 18px; display: grid; gap: 4px; }
  .result-card {
    background: var(--mc-neutral-850, #15191e);
    border: 1px solid var(--mc-border-strong, #3d4856);
    border-radius: var(--mc-radius-md, 10px);
    padding: 14px;
    display: grid;
    gap: 10px;
    font-size: 12px;
  }
  .result-card.ok { border-color: rgba(87, 201, 138, 0.45); }
  .result-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .result-kicker { display: block; font-size: 10px; letter-spacing: 0.12em; color: var(--mc-ok, #57c98a); font-weight: 700; }
  .result-title { font-size: 14px; letter-spacing: 0.01em; }
  .result-meta { display: flex; flex-wrap: wrap; gap: 10px; font-size: 11px; color: var(--mc-text-muted, #9aa5b1); }
  .result-summary {
    display: flex; justify-content: space-between; align-items: center; gap: 14px; flex-wrap: wrap;
    background: var(--mc-neutral-900, #101317); border: 1px solid var(--mc-border, #2e3641); border-radius: var(--mc-radius-sm, 6px); padding: 10px 12px;
  }
  .summary-main { display: grid; gap: 3px; min-width: 0; }
  .summary-label { font-size: 10px; color: var(--mc-text-dim, #6f7a87); letter-spacing: 0.08em; text-transform: uppercase; }
  .output-path { font-size: 11px; color: var(--mc-text, #e9edf2); word-break: break-all; }
  .summary-sub { font-size: 11px; color: var(--mc-tungsten-amber, #f2a33c); }
  .result-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .action-feedback { font-size: 11px; color: var(--mc-ok, #57c98a); }
  .result-metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .result-metrics > div { background: var(--mc-neutral-900, #101317); border: 1px solid var(--mc-border, #2e3641); border-radius: var(--mc-radius-sm, 6px); padding: 7px 9px; display: grid; gap: 2px; }
  .result-metrics span { font-size: 10px; color: var(--mc-text-muted, #9aa5b1); }
  .result-metrics code { font-size: 11px; color: var(--mc-text, #e9edf2); word-break: break-all; }
  .export-checks {
    background: var(--mc-neutral-900, #101317);
    border: 1px solid var(--mc-border, #2e3641);
    border-radius: var(--mc-radius-sm, 6px);
    padding: 9px 10px;
    display: grid;
    gap: 5px;
  }
  .check-row { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .check-status { font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: var(--mc-neutral-700, #252c35); color: var(--mc-text, #e9edf2); }
  .check-status.pass { background: var(--mc-ok-soft, rgba(87, 201, 138, 0.12)); color: var(--mc-ok, #57c98a); }
  .check-status.fail { background: var(--mc-danger-soft, rgba(239, 107, 107, 0.12)); color: var(--mc-danger, #ef6b6b); }
  .check-status.human { background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14)); color: var(--mc-tungsten-amber, #f2a33c); }
  .check-label { font-weight: 600; }
  .check-detail { color: var(--mc-text-muted, #9aa5b1); }
  .qa-details { border-top: 1px solid var(--mc-border, #2e3641); padding-top: 8px; }
  .qa-details summary { cursor: pointer; font-size: 11px; font-weight: 600; color: var(--mc-text-muted, #9aa5b1); }
  .paths-box { margin-top: 8px; background: var(--mc-neutral-950, #0a0c0f); border-radius: var(--mc-radius-sm, 6px); padding: 8px; font-size: 11px; display: grid; gap: 3px; }
  .paths-box > div { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 8px; }
  .paths-box span { color: var(--mc-text-muted, #9aa5b1); }
  .paths-box code { word-break: break-all; color: var(--mc-text, #e9edf2); }
  .block-hint { font-size: 12px; color: var(--mc-danger, #ef6b6b); }
  /* B-04: compact vertical rhythm on short windows (e.g. 900x700) so the
     success result card fits above the footer without clipping/overlap. */
  @media (max-height: 760px) {
    .modal-head { padding: 10px 18px; }
    .modal-body { padding: 12px 18px; gap: 10px; }
    .modal-footer { padding: 8px 18px; }
    .result-card { padding: 10px; gap: 6px; }
    .result-summary { padding: 7px 10px; }
    .result-metrics { gap: 6px; }
    .result-metrics > div { padding: 5px 8px; }
    .export-checks { padding: 7px 8px; gap: 3px; }
    .qa-details { padding-top: 6px; }
  }
  @media (max-width: 720px) {
    .modal-body { padding: 14px 16px 16px; }
    .modal-head, .modal-footer { padding-left: 16px; padding-right: 16px; }
    .form-grid, .result-metrics { grid-template-columns: 1fr; }
    .form-grid .full-span { grid-column: span 1; }
  }
</style>
