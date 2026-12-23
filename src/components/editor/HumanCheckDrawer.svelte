<script lang="ts">
  import {
    exportHumanCheckPackage,
    exportU08HumanCheckPackage,
    exportU10HumanCheckPackage,
    exportU11HumanCheckPackage,
    exportU12HumanCheckPackage,
    fetchU12Level2Matrix,
    sendWindowAction,
    toggleDetachedWindow,
  } from '../../lib/editor/api';
  import { createImeGuardState, evaluateImeKeyGuard, onCompositionEnd, onCompositionStart } from '../../lib/editor/imeGuard';
  import { detectHostOs } from '../../lib/editor/hostPlatform';
  import { modalA11y } from '../../lib/editor/modalA11y';
  import { sanitizeHumanChecksPending } from '../../lib/editor/u10Review';
  import { defaultShortsHumanChecks } from '../../lib/editor/u11Shorts';
  import {
    computeLevel2Matrix,
    computeLevel2OverallStatus,
    sanitizeAllHumanChecksPending,
    type Level2AxisRow,
    type Level2OverallStatus,
  } from '../../lib/editor/u12Level2';
  import type { FourStateHashes, PendingHumanCheckItem } from '../../lib/editor/types';

  interface Props {
    open: boolean;
    checks: PendingHumanCheckItem[];
    u08Checks?: PendingHumanCheckItem[];
    u10Checks?: PendingHumanCheckItem[];
    u11Checks?: PendingHumanCheckItem[];
    u12Checks?: PendingHumanCheckItem[];
    hashes: FourStateHashes;
    sequenceKind: 'mv' | 'shorts';
    playheadFrame: number;
    avDriftMs: number;
    decodeMs: number;
    presentMs: number;
    isPlaying: boolean;
    showSafeArea: boolean;
    onToggleSafeArea: () => void;
    onToggleReferencePlay: () => void;
    onLoadSpecimen: (kind: 'mv_v0' | 'shorts_v0' | 'tl400' | 'tl500') => void;
    onClose: () => void;
  }

  let {
    open,
    checks,
    u08Checks = [],
    u10Checks = [],
    u11Checks = [],
    u12Checks = [],
    hashes,
    sequenceKind,
    playheadFrame,
    avDriftMs,
    decodeMs,
    presentMs,
    isPlaying,
    showSafeArea,
    onToggleSafeArea,
    onToggleReferencePlay,
    onLoadSpecimen,
    onClose,
  }: Props = $props();

  const imeCheck = createImeGuardState();
  const hostOs = detectHostOs();
  let activeTab = $state<'u07' | 'u08' | 'u10' | 'u11' | 'l2'>('u07');
  let resolvedU10Checks = $derived(sanitizeHumanChecksPending(u10Checks));
  let resolvedU11Checks = $derived(
    u11Checks.length > 0 ? u11Checks : defaultShortsHumanChecks(),
  );
  let resolvedU12Checks = $derived(sanitizeAllHumanChecksPending(u12Checks));
  let l2MatrixRows = $state<Level2AxisRow[]>(
    computeLevel2Matrix({}, {}, sanitizeAllHumanChecksPending([])),
  );
  let l2OverallStatus = $state<Level2OverallStatus>('PENDING_REAL_WORKS_AND_HUMAN_CHECK');
  let l2MatrixStatus = $state('');
  let imeStatusText = $state('IDLE');
  let imeLeakCount = $state(0);
  let imeSample = $state('');
  let windowProbeResult = $state('프로브 미실행');
  let notes = $state('');
  let exportStatus = $state('');

  function handleImeKeyDown(e: KeyboardEvent) {
    const decision = evaluateImeKeyGuard(
      {
        code: e.code,
        key: e.key,
        keyCode: e.keyCode,
        isComposing: e.isComposing,
        metaKey: e.metaKey,
        ctrlKey: e.ctrlKey,
        target: e.currentTarget as HTMLElement | null,
      },
      imeCheck,
      performance.now(),
      hostOs
    );
    if ((imeCheck.isComposing || e.isComposing) && decision.action === 'allow_shortcut') {
      imeLeakCount += 1;
    }
    imeStatusText = imeCheck.isComposing ? 'COMPOSING (단축키 차단 중)' : 'IDLE';
  }

  async function probeWindow() {
    try {
      const rep = await sendWindowAction('monitor_info');
      windowProbeResult = `${rep.width}x${rep.height} · scale=${rep.scale_factor.toFixed(2)} · fullscreen=${rep.fullscreen} · ${rep.detail}`;
    } catch (err) {
      windowProbeResult = err instanceof Error ? err.message : '프로브 실패';
    }
  }

  async function exportSupportPackage() {
    try {
      const res = await exportHumanCheckPackage({
        items: checks,
        notes,
        filename: 'human_check_package',
      });
      exportStatus = `U07 저장 완료 (${res.overall_status}): ${res.json_path}`;
    } catch (err) {
      exportStatus = err instanceof Error ? err.message : '내보내기 실패';
    }
  }

  async function exportU08Package() {
    try {
      const res = await exportU08HumanCheckPackage({
        items: u08Checks,
        notes,
        filename: 'u08_human_check_package',
      });
      exportStatus = `U08 M-01~M-05 저장 완료 (${res.overall_status}): ${res.json_path}`;
    } catch (err) {
      exportStatus = err instanceof Error ? err.message : 'U08 내보내기 실패';
    }
  }

  async function exportU10Package() {
    try {
      const res = await exportU10HumanCheckPackage({
        items: resolvedU10Checks,
        notes,
        filename: 'u10_human_check_package',
      });
      exportStatus = `U10 C-01~02 · R-01~03 저장 완료 (${res.overall_status}): ${res.json_path}`;
    } catch (err) {
      exportStatus = err instanceof Error ? err.message : 'U10 내보내기 실패';
    }
  }

  async function exportU11Package() {
    try {
      const res = await exportU11HumanCheckPackage({
        items: resolvedU11Checks,
        notes,
        filename: 'u11_human_check_package',
      });
      exportStatus = `U11b S-01~S-05 저장 완료 (${res.overall_status}): ${res.json_path}`;
    } catch (err) {
      exportStatus = err instanceof Error ? err.message : 'U11 내보내기 실패';
    }
  }

  async function refreshL2Matrix() {
    try {
      const res = await fetchU12Level2Matrix();
      l2MatrixRows = res.rows;
      l2OverallStatus = res.overall_status;
      l2MatrixStatus = `8행 판정표 동기화 (${res.schema_version})`;
    } catch (err) {
      l2MatrixRows = computeLevel2Matrix({}, {}, resolvedU12Checks);
      l2OverallStatus = computeLevel2OverallStatus(l2MatrixRows);
      l2MatrixStatus = err instanceof Error ? `로컬 기본표 사용: ${err.message}` : '로컬 기본표 사용';
    }
  }

  async function exportU12Package() {
    try {
      const res = await exportU12HumanCheckPackage({
        items: resolvedU12Checks,
        notes,
        filename: 'u12_human_check_package',
      });
      exportStatus = `L2 23건 통합 저장 완료 (${res.overall_status}): ${res.json_path}`;
    } catch (err) {
      exportStatus = err instanceof Error ? err.message : 'U12 내보내기 실패';
    }
  }
</script>

{#if open}
  <div class="modal-backdrop" role="presentation">
    <div
      class="drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="human-check-title"
      use:modalA11y={{ onEscape: onClose }}
      data-testid="human-check-drawer"
    >
      <header class="drawer-head">
        <h3 id="human-check-title">사람 판정 지원 패키지 (`PENDING_HUMAN_CHECK`) & 실창 확인 도우미</h3>
        <button type="button" class="close-btn" onclick={onClose}>닫기</button>
      </header>
      <div class="tab-bar">
        <button
          type="button"
          class:active={activeTab === 'u07'}
          onclick={() => (activeTab = 'u07')}
        >
          U07 H-01 ~ H-04 ({checks.length})
        </button>
        <button
          type="button"
          class:active={activeTab === 'u08'}
          onclick={() => (activeTab = 'u08')}
          data-testid="u08-human-tab"
        >
          U08 M-01 ~ M-05 ({u08Checks.length})
        </button>
        <button
          type="button"
          class:active={activeTab === 'u10'}
          onclick={() => (activeTab = 'u10')}
          data-testid="u10-human-tab"
        >
          U10 C-01~02 · R-01~03 ({resolvedU10Checks.length})
        </button>
        <button
          type="button"
          class:active={activeTab === 'u11'}
          onclick={() => (activeTab = 'u11')}
          data-testid="u11-human-tab"
        >
          U11b S-01 ~ S-05 ({resolvedU11Checks.length})
        </button>
        <button
          type="button"
          class:active={activeTab === 'l2'}
          onclick={() => {
            activeTab = 'l2';
            void refreshL2Matrix();
          }}
          data-testid="l2-human-tab"
        >
          L2 통합 ({resolvedU12Checks.length})
        </button>
      </div>
      <p class="notice">
        H-01 ~ H-04, M-01 ~ M-05, C-01 ~ C-02, R-01 ~ R-03, S-01 ~ S-05, L2-01 ~ L2-04 (총 23건)은 자동화로 통과(PASS)를 대체·위장하지 않습니다. 아래 보조 도구를 사용해 실제 맥 실창에서 확인한 뒤 기록 양식을 저장하세요.
      </p>

      {#if activeTab === 'u07'}
        <ul class="check-list">
          {#each checks as chk (chk.id)}
            <li>
              <div>
                <strong>{chk.id}</strong> — {chk.title}
              </div>
              <span class="pending-badge">{chk.status}</span>
            </li>
          {/each}
        </ul>
      {:else if activeTab === 'u08'}
        <ul class="check-list" data-testid="u08-check-list">
          {#each u08Checks as chk (chk.id)}
            <li>
              <div>
                <strong>{chk.id}</strong> — {chk.title}
              </div>
              <span class="pending-badge">{chk.status}</span>
            </li>
          {/each}
        </ul>
      {:else if activeTab === 'u10'}
        <ul class="check-list" data-testid="u10-check-list">
          {#each resolvedU10Checks as chk (chk.id)}
            <li>
              <div>
                <strong>{chk.id}</strong> — {chk.title}
              </div>
              <span class="pending-badge">{chk.status}</span>
            </li>
          {/each}
        </ul>
      {:else if activeTab === 'u11'}
        <ul class="check-list" data-testid="u11-check-list">
          {#each resolvedU11Checks as chk (chk.id)}
            <li>
              <div>
                <strong>{chk.id}</strong> — {chk.title}
              </div>
              <span class="pending-badge">{chk.status}</span>
            </li>
          {/each}
        </ul>
      {:else}
        <div class="l2-matrix-panel" data-testid="l2-matrix-panel">
          <div class="l2-summary-head">
            <span>Level 2 종합 판정: <strong data-testid="l2-overall-status">{l2OverallStatus}</strong></span>
            <button type="button" onclick={refreshL2Matrix} data-testid="refresh-l2-matrix-btn">
              8행 판정표 새로고침
            </button>
          </div>
          {#if l2MatrixStatus}
            <div class="l2-sync-note">{l2MatrixStatus}</div>
          {/if}
          <table class="l2-table" data-testid="l2-8row-table">
            <thead>
              <tr>
                <th>#</th>
                <th>축</th>
                <th>Auto</th>
                <th>Real</th>
                <th>Human</th>
                <th>판정</th>
              </tr>
            </thead>
            <tbody>
              {#each l2MatrixRows as row (row.axis_id)}
                <tr data-testid={`l2-row-${row.axis_no}`}>
                  <td>{row.axis_no}</td>
                  <td>{row.name}</td>
                  <td>{row.auto}</td>
                  <td>{row.real}</td>
                  <td>{row.human}</td>
                  <td>{row.overall}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <ul class="check-list" data-testid="u12-check-list">
            {#each resolvedU12Checks as chk (chk.id)}
              <li>
                <div>
                  <strong>{chk.id}</strong> — {chk.title}
                </div>
                <span class="pending-badge">{chk.status}</span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      <div class="support-grid">
        <div class="support-card">
          <div class="card-title">H-01 · 리타임/립싱크 + 한글 IME 3중 가드 확인</div>
          <div class="card-row">
            <input
              type="text"
              class="ime-input"
              placeholder="한글 조합 중 Space/J/K/L/B 누수 여부 입력..."
              bind:value={imeSample}
              oncompositionstart={() => {
                onCompositionStart(imeCheck);
                imeStatusText = 'COMPOSING (단축키 차단 중)';
              }}
              oncompositionend={() => {
                onCompositionEnd(imeCheck);
                imeStatusText = 'COOLDOWN -> IDLE';
              }}
              onkeydown={handleImeKeyDown}
            />
          </div>
          <div class="card-meta">
            IME: <strong>{imeStatusText}</strong> · 가드 누수: <strong>{imeLeakCount}</strong>건
          </div>
        </div>

        <div class="support-card">
          <div class="card-title">H-02 · 다해상도 실창 가독성 & 90% Safe Area</div>
          <div class="btns">
            <button type="button" onclick={probeWindow}>해상도·스케일 프로브</button>
            <button type="button" onclick={onToggleSafeArea}>
              Safe Area ({showSafeArea ? 'ON' : 'OFF'})
            </button>
            <button type="button" onclick={() => void sendWindowAction('resize')}>표준 크기 복원</button>
          </div>
          <div class="card-meta">{windowProbeResult}</div>
        </div>

        <div class="support-card">
          <div class="card-title">H-03 · 실제 작업감 & 60초 A/V 기준 재생</div>
          <div class="btns">
            <button type="button" onclick={onToggleReferencePlay}>
              {isPlaying ? '기준 재생 정지' : '60초 기준 재생 시작'}
            </button>
            <button type="button" onclick={() => void toggleDetachedWindow(true)}>{hostOs === 'macos' ? '분리 Metal 창 보이기' : '분리 미리보기 창 보이기'}</button>
          </div>
          <div class="card-meta">
            frame={playheadFrame} · av_drift={avDriftMs.toFixed(2)}ms · decode={decodeMs.toFixed(2)}ms · present={presentMs.toFixed(2)}ms
          </div>
        </div>

        <div class="support-card">
          <div class="card-title">H-04 · MV/Shorts 종횡비 & 크롭/레터박스 시편 전환</div>
          <div class="btns">
            <button type="button" onclick={() => onLoadSpecimen('mv_v0')}>MV 900f (1344×768)</button>
            <button type="button" onclick={() => onLoadSpecimen('shorts_v0')}>Shorts 450f (1080×1920)</button>
            <button type="button" onclick={() => onLoadSpecimen('tl400')}>TL400</button>
            <button type="button" onclick={() => onLoadSpecimen('tl500')}>TL500</button>
          </div>
          <div class="card-meta">현재 시편: <strong>{sequenceKind.toUpperCase()}</strong></div>
        </div>
      </div>

      <div class="export-row">
        <textarea
          rows="2"
          placeholder="확인자 관찰 메모 (사람 확인 전까지 상태는 항상 PENDING_HUMAN_CHECK로 저장됨)"
          bind:value={notes}
        ></textarea>
        <div class="btns">
          <button type="button" onclick={exportSupportPackage}>
            U07 H-01~04 저장 (PENDING_HUMAN_CHECK)
          </button>
          <button type="button" onclick={exportU08Package} data-testid="export-u08-human-btn">
            U08 M-01~05 저장 (PENDING_HUMAN_CHECK)
          </button>
          <button type="button" onclick={exportU10Package} data-testid="export-u10-human-btn">
            U10 C-01~02 · R-01~03 저장 (PENDING_HUMAN_CHECK)
          </button>
          <button type="button" onclick={exportU11Package} data-testid="export-u11-human-btn">
            U11b S-01~05 저장 (PENDING_HUMAN_CHECK)
          </button>
          <button type="button" onclick={exportU12Package} data-testid="export-u12-human-btn">
            L2 23건 통합 저장 (PENDING_HUMAN_CHECK)
          </button>
        </div>
        {#if exportStatus}
          <div class="export-status">{exportStatus}</div>
        {/if}
      </div>

      <div class="hashes-box">
        <div><code>state_hash:</code> <code>{hashes.state_hash}</code></div>
        <div><code>frame_map_hash:</code> <code>{hashes.frame_map_hash}</code></div>
        <div><code>timeline_hash:</code> <code>{hashes.timeline_hash}</code></div>
        <div><code>lock_table_hash:</code> <code>{hashes.lock_table_hash}</code></div>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(6, 9, 15, 0.72);
    display: grid;
    place-items: center;
    z-index: 60;
  }
  .drawer {
    width: min(820px, 94vw);
    max-height: 92vh;
    overflow-y: auto;
    background: #141925;
    border: 1px solid #3b4c6b;
    border-radius: 10px;
    padding: 16px;
    color: #e2e8f0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .drawer-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .tab-bar {
    display: flex;
    gap: 8px;
  }
  .tab-bar button {
    background: #1b2232;
    color: #cbd5e1;
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .tab-bar button.active {
    background: #2b3854;
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: #fff;
  }
  .drawer-head h3 {
    margin: 0;
    font-size: 15px;
  }
  .notice {
    margin: 0;
    font-size: 12px;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .check-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .check-list li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    background: #0d121c;
    border: 1px solid #253247;
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 12px;
  }
  .pending-badge {
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    background: #422006;
    color: var(--mc-tungsten-amber, #f2a33c);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
  }
  .support-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
    gap: 8px;
  }
  .l2-matrix-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .l2-summary-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
  }
  .l2-summary-head button {
    background: #1e293b;
    color: #e2e8f0;
    border: 1px solid #475569;
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .l2-sync-note {
    font-size: 11px;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .l2-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11px;
    background: #0d121c;
  }
  .l2-table th,
  .l2-table td {
    border: 1px solid #253247;
    padding: 5px 6px;
    text-align: left;
  }
  .l2-table th {
    background: #161f30;
    color: #cbd5e1;
  }
  .support-card {
    background: #0d121c;
    border: 1px solid #253247;
    border-radius: 6px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .card-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .card-row {
    display: flex;
    gap: 6px;
  }
  .ime-input,
  textarea {
    width: 100%;
    box-sizing: border-box;
    background: #090d16;
    color: #f8fafc;
    border: 1px solid #334155;
    border-radius: 5px;
    padding: 6px 8px;
    font-size: 12px;
  }
  .card-meta,
  .export-status {
    font-size: 11px;
    color: #94a3b8;
  }
  .export-row {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .btns {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .btns button,
  .close-btn {
    background: #233046;
    color: #e2e8f0;
    border: 1px solid #3b4b66;
    border-radius: 5px;
    padding: 5px 10px;
    font-size: 11px;
    cursor: pointer;
  }
  .hashes-box {
    background: #0b0f17;
    border: 1px solid #253247;
    border-radius: 6px;
    padding: 8px 10px;
    font-size: 11px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow-wrap: anywhere;
  }
</style>
