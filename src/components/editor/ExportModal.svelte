<script lang="ts">
  import { fetchRenderStatus, triggerLocalRender } from '../../lib/editor/api';
  import { modalA11y } from '../../lib/editor/modalA11y';
  import { resolveExportPresetPayload, type UiEncodePreset } from '../../lib/editor/u11Shorts';
  import { buildExportRenderPlan, exportDimensions, loadSavedEffectRecipes, type ExportSettings } from '../../lib/editor/effectPlan';
  import {
    resolveDiagnosticTarget,
    resolveRenderDiagnosticTarget,
    summarizeExportChecks,
  } from '../../lib/editor/u08Export';
  import type {
    JsonClip,
    LocalRenderResponse,
    PreRenderStatusDto,
    RenderJobStatusDto,
  } from '../../lib/editor/types';

  interface Props {
    open: boolean;
    preRenderGate: PreRenderStatusDto;
    defaultOutDir?: string;
    projectId: string;
    sequenceKind?: 'mv' | 'shorts';
    clips?: JsonClip[];
    subtitleCount?: number;
    range?: { startFrame: number; endFrame: number } | null;
    onClose: () => void;
    onRendered?: (resp: LocalRenderResponse) => void;
    onJumpToDiagnostic?: (frame: number, clipId: string | null) => void;
  }

  let {
    open,
    preRenderGate,
    defaultOutDir = '',
    projectId,
    sequenceKind = 'mv',
    clips = [],
    subtitleCount = 0,
    range = null,
    onClose,
    onRendered,
    onJumpToDiagnostic,
  }: Props = $props();

  let compareMode = $state<'sw-bitexact' | 'hw-decode-exact'>('sw-bitexact');
  let preset = $state<UiEncodePreset>('medium');
  let outDir = $state('');
  let dualVerify = $state(true);
  let comparePreview = $state(true);
  let verifyReplay = $state(true);
  let exportFormat = $state<ExportSettings['format']>('mp4');
  let exportAspect = $state<ExportSettings['aspect']>('16:9');
  let exportBase = $state(1920);
  let exportFps = $state(30);
  let exportBitrate = $state(16);
  const exportDims = $derived(exportDimensions(exportAspect, exportBase));

  let running = $state(false);
  let jobStatus = $state<RenderJobStatusDto | null>(null);
  let result = $state<LocalRenderResponse | null>(null);
  let httpStatus = $state<number | null>(null);
  let errText = $state<string | null>(null);

  // Persist export settings across sessions (scripts/output-format serialize).
  let settingsRestored = $state(false);
  $effect(() => {
    if (!settingsRestored) {
      settingsRestored = true;
      try {
        const saved = JSON.parse(localStorage.getItem('montacut-export-settings') ?? 'null');
        if (saved) {
          if (['mp4', 'mov', 'gif'].includes(saved.format)) exportFormat = saved.format;
          if (['16:9', '9:16', '1:1'].includes(saved.aspect)) exportAspect = saved.aspect;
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

  $effect(() => {
    if (open && sequenceKind === 'shorts' && preset === 'medium') {
      preset = 'shorts_1080x1920';
      exportAspect = '9:16';
    }
    if (open && !outDir && defaultOutDir) {
      outDir = `${defaultOutDir.replace(/\/+$/, '')}/renders`;
    }
  });

  async function runLocalRender() {
    if (running || !preRenderGate.ok) return;
    running = true;
    errText = null;
    result = null;
    httpStatus = null;

    const timer = setInterval(async () => {
      try {
        jobStatus = await fetchRenderStatus();
      } catch {
        // Ignore transient poll errors while render runs
      }
    }, 800);

    try {
      const effectRecipes = loadSavedEffectRecipes();
      const exportSettings: ExportSettings = {
        format: exportFormat, aspect: exportAspect,
        width: exportDims.width, height: exportDims.height,
        fps: exportFps, bitrateMbps: exportBitrate,
      };
      // Deterministic plan preview (same JSON the engine renders from).
      const renderPlan = buildExportRenderPlan(exportSettings, effectRecipes);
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
      if (!data.ok) {
        errText = data.error ?? (data.blocked ? 'Pre-Render Gate 차단됨 (0 bytes)' : '출력 실패');
      } else {
        onRendered?.(data);
      }
    } catch (err) {
      errText = err instanceof Error ? err.message : '로컬 출력 요청 실패';
    } finally {
      clearInterval(timer);
      try {
        jobStatus = await fetchRenderStatus();
      } catch {
        // Ignore final poll error
      }
      running = false;
    }
  }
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
    >
      <header class="modal-head">
        <h3 id="export-modal-title">로컬 출력 <span class="modal-sub">{projectId}</span></h3>
        <button type="button" class="close-btn" onclick={onClose} disabled={running}>닫기</button>
      </header>

      {#if range}
        <div class="range-export-note" data-testid="export-range-note">
          선택 구간 출력: <strong>F:{range.startFrame} → F:{range.endFrame}</strong>
          ({range.endFrame - range.startFrame}프레임)
        </div>
      {/if}
      <section class="gate-box" class:blocked={!preRenderGate.ok} data-gate-state={preRenderGate.ok ? 'PASS' : 'BLOCKED'}>
        <div class="gate-title">
          <strong>{preRenderGate.ok ? '출력 준비 완료' : '출력 차단'}</strong> — {preRenderGate.ok ? '모든 사전 검사를 통과했습니다.' : preRenderGate.note}
        </div>
        {#if preRenderGate.diagnostics.length > 0}
          <ul class="diag-list">
            {#each preRenderGate.diagnostics as d, idx (`diag-${idx}`)}
              {@const target = resolveDiagnosticTarget(d, clips)}
              <li>
                <code>{d.diagnostic.primary_code}</code>
                {#if d.detail.asset_id}<span>(asset: {d.detail.asset_id})</span>{/if}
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
                    문제 위치로 이동 ({target.label})
                  </button>
                {:else}
                  <span class="diag-no-location" data-testid="diag-no-location">
                    위치 정보 없음 — {target.label} · 타임라인에서 해당 자산/잠금을 직접 확인하세요
                  </span>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <div class="form-grid">
        <label>
          <span>비교 모드</span>
          <select bind:value={compareMode} disabled={running}>
            <option value="sw-bitexact">정밀 비교 (SwBitExact · 비트 동일)</option>
            <option value="hw-decode-exact">하드웨어 가속 비교 (HwDecodeExact)</option>
          </select>
        </label>

        <label>
          <span>인코드 프리셋</span>
          <select bind:value={preset} disabled={running}>
            <option value="medium">표준 품질 (medium)</option>
            <option value="veryfast">빠르게 (veryfast)</option>
            <option value="shorts_1080x1920">쇼츠 1080×1920 (30fps)</option>
          </select>
        </label>

        <label class="full-span">
          <span>출력 폴더</span>
          <input type="text" bind:value={outDir} disabled={running} placeholder="기본 renders 디렉터리 사용" />
        </label>
      </div>

      <div class="form-grid" data-testid="export-settings">
        <label><span>파일 형식</span>
          <select bind:value={exportFormat} disabled={running}>
            <option value="mp4">MP4</option><option value="mov">MOV</option><option value="gif">GIF (짧은 구간)</option>
          </select></label>
        <label><span>화면 비율</span>
          <select bind:value={exportAspect} disabled={running}>
            <option value="16:9">16:9 가로</option><option value="9:16">9:16 세로</option><option value="1:1">1:1 정사각</option>
          </select></label>
        <label><span>해상도 (긴 변)</span>
          <select bind:value={exportBase} disabled={running}>
            <option value={3840}>3840 (4K)</option><option value={2560}>2560 (QHD)</option>
            <option value={1920}>1920 (FHD)</option><option value={1280}>1280 (HD)</option><option value={854}>854</option>
          </select></label>
        <label><span>프레임레이트</span>
          <select bind:value={exportFps} disabled={running}>
            <option value={24}>24fps</option><option value={30}>30fps</option><option value={60}>60fps</option>
          </select></label>
        <label><span>비트레이트 (Mbps)</span>
          <input type="number" min="1" max="200" bind:value={exportBitrate} disabled={running} /></label>
        <div class="export-summary" data-testid="export-settings-summary">
          {exportFormat.toUpperCase()} · {exportDims.width}×{exportDims.height} · {exportFps}fps · {exportBitrate}Mbps
          <span data-testid="export-size-estimate">예상 약 {((exportBitrate * 60) / 8).toFixed(1)}MB/분</span>
          {#if exportFormat === 'gif'}
            <span data-testid="gif-export-note">GIF 계획: 최대 30초 · 960×960 · 50fps · 25MB, 2패스 팔레트 (scripts/gif-export)</span>
          {/if}
        </div>
      </div>

      <div class="checks-row">
        <label><input type="checkbox" bind:checked={dualVerify} disabled={running} /> A/B 이중 검증</label>
        <label><input type="checkbox" bind:checked={comparePreview} disabled={running} /> 프리뷰↔출력 컷 경계 대조</label>
        <label><input type="checkbox" bind:checked={verifyReplay} disabled={running} /> 레시피 재실행 검증</label>
      </div>

      <div class="actions-row">
        <button
          type="button"
          class="run-btn"
          disabled={!preRenderGate.ok || running}
          onclick={runLocalRender}
          data-testid="run-local-render-btn"
        >
          {running ? `출력·검증 실행 중... (${jobStatus?.elapsed_ms ?? 0}ms)` : '출력 실행'}
        </button>
        {#if !preRenderGate.ok}
          <span class="block-hint">Pre-Render Gate 차단 상태에서는 출력이 비활성화됩니다.</span>
        {/if}
      </div>

      {#if errText}
        <div class="error-box" role="alert">
          HTTP {httpStatus ?? '-'}: {errText}
          {#if result?.diagnostics && result.diagnostics.length > 0}
            <ul>
              {#each result.diagnostics as diag, i (`rdiag-${i}`)}
                {@const target = resolveRenderDiagnosticTarget(diag, clips)}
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
                      문제 위치로 이동 ({target.label})
                    </button>
                  {:else}
                    <span class="diag-no-location" data-testid="diag-no-location">
                      위치 정보 없음 — {target.label}
                    </span>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {/if}

      {#if result}
        <section class="result-box" class:ok={result.ok}>
          <div class="res-head">
            <strong>{result.ok ? 'LOCAL RENDER VERIFIED' : 'LOCAL RENDER FAILED'}</strong>
            <span>mode={result.compare_mode} · elapsed={result.elapsed_ms}ms</span>
          </div>
          <div class="res-grid">
            <div><span>nb_frames:</span> <code>{result.nb_frames ?? '-'}</code></div>
            <div><span>wav_sample_count:</span> <code>{result.wav_sample_count ?? '-'}</code></div>
            <div><span>master_pcm_max_abs_diff:</span> <code>{result.master_pcm_max_abs_diff ?? '-'}</code></div>
            <div><span>mp4_bytes_equal:</span> <code>{String(result.mp4_bytes_equal ?? '-')}</code></div>
            <div><span>wav_bytes_equal:</span> <code>{String(result.wav_bytes_equal ?? '-')}</code></div>
            <div><span>framemd5_equal:</span> <code>{String(result.decoded_video_framemd5_equal ?? '-')}</code></div>
            <div><span>audio_pcm_equal:</span> <code>{String(result.decoded_audio_pcm_equal ?? '-')}</code></div>
            <div><span>replay_matches_run_a:</span> <code>{String(result.replay_matches_run_a ?? '-')}</code></div>
            <div>
              <span>preview_vs_output_0f:</span>
              <code>
                {result.preview_vs_output
                  ? `${result.preview_vs_output.all_zero_frame_aligned} (max_offset=${result.preview_vs_output.max_offset_frames}f, cuts=${result.preview_vs_output.checked_boundaries})`
                  : '-'}
              </code>
            </div>
          </div>
          <div class="export-checks" data-testid="export-check-summary">
            <strong>출력 자동 검사 요약</strong>
            {#each summarizeExportChecks(result, { subtitleCount }) as row (row.key)}
              <div class="check-row" data-check-key={row.key} data-check-status={row.status}>
                <span class="check-status {row.status}">
                  {row.status === 'pass'
                    ? 'PASS'
                    : row.status === 'fail'
                      ? 'FAIL'
                      : row.status === 'human'
                        ? '사람 확인'
                        : '미실행'}
                </span>
                <span class="check-label">{row.label}</span>
                <span class="check-detail">{row.detail}</span>
              </div>
            {/each}
          </div>
          <div class="paths-box">
            <div><code>recipe_hash:</code> <code>{result.recipe_hash}</code></div>
            <div><code>mp4_sha256:</code> <code>{result.mp4_sha256}</code></div>
            <div><code>wav_sha256:</code> <code>{result.wav_sha256}</code></div>
            <div><code>run_a_mp4:</code> <code>{result.run_a_mp4}</code></div>
            <div><code>run_a_wav:</code> <code>{result.run_a_wav}</code></div>
          </div>
        </section>
      {/if}
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(6, 9, 15, 0.76);
    display: grid;
    place-items: center;
    z-index: 70;
  }
  .export-modal {
    width: min(860px, 94vw);
    max-height: 92vh;
    overflow-y: auto;
    background: #141925;
    border: 1px solid #3b4c6b;
    border-radius: 10px;
    padding: 16px;
    color: #e2e8f0;
    display: grid;
    gap: 12px;
  }
  .modal-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .modal-head h3 {
    margin: 0;
    font-size: 15px;
  }
  .modal-sub {
    font-size: 11px;
    font-weight: 400;
    color: #94a3b8;
    margin-left: 6px;
  }
  .close-btn {
    background: #232d40;
    color: #e2e8f0;
    border: 1px solid #475569;
    border-radius: 6px;
    padding: 4px 10px;
    cursor: pointer;
  }
  .range-export-note {
    background: #1e293b;
    border: 1px solid #2563eb;
    color: #bfdbfe;
    border-radius: 6px;
    padding: 6px 10px;
    font-size: 12px;
    margin-bottom: 8px;
  }
  .gate-box {
    background: #11241c;
    border: 1px solid #2e6b4e;
    border-radius: 8px;
    padding: 10px;
    font-size: 12px;
  }
  .gate-box.blocked {
    background: #2c1418;
    border-color: #b91c1c;
  }
  .diag-list {
    margin: 6px 0 0;
    padding-left: 18px;
    display: grid;
    gap: 4px;
  }
  .diag-jump-btn {
    margin-left: 8px;
    background: #7f1d1d;
    color: #fecaca;
    border: 1px solid #ef4444;
    border-radius: 5px;
    padding: 2px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .diag-no-location {
    margin-left: 8px;
    color: #fca5a5;
    font-size: 11px;
  }
  .export-checks {
    background: #0b101b;
    border: 1px solid #2b384e;
    border-radius: 6px;
    padding: 8px;
    display: grid;
    gap: 4px;
  }
  .check-row {
    display: flex;
    gap: 8px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .check-status {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: #334155;
    color: #e2e8f0;
  }
  .check-status.pass {
    background: #052e16;
    color: #86efac;
  }
  .check-status.fail {
    background: #7f1d1d;
    color: #fecaca;
  }
  .check-status.human {
    background: #78350f;
    color: #fde68a;
  }
  .check-label {
    font-weight: 600;
  }
  .check-detail {
    color: #94a3b8;
  }
  .form-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    font-size: 12px;
  }
  .form-grid label {
    display: grid;
    gap: 4px;
  }
  .form-grid .full-span {
    grid-column: span 2;
  }
  .form-grid select,
  .form-grid input {
    background: #0d111a;
    color: #e2e8f0;
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 6px 8px;
    font-size: 12px;
  }
  .checks-row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-size: 12px;
  }
  .checks-row label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .actions-row {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .run-btn {
    background: #1d4ed8;
    color: #fff;
    border: 1px solid #3b82f6;
    border-radius: 6px;
    padding: 8px 14px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .run-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .block-hint {
    font-size: 12px;
    color: #fca5a5;
  }
  .error-box {
    background: #2c1418;
    border: 1px solid #ef4444;
    border-radius: 8px;
    padding: 10px;
    font-size: 12px;
    color: #fecaca;
  }
  .result-box {
    background: #101622;
    border: 1px solid #475569;
    border-radius: 8px;
    padding: 10px;
    display: grid;
    gap: 8px;
    font-size: 12px;
  }
  .result-box.ok {
    border-color: #22c55e;
  }
  .res-head {
    display: flex;
    justify-content: space-between;
  }
  .res-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }
  .paths-box {
    background: #0b0f18;
    border-radius: 6px;
    padding: 8px;
    font-size: 11px;
    word-break: break-all;
    display: grid;
    gap: 3px;
  }
</style>
