<script lang="ts">
  import {
    classifyProjectOpenError,
    validateProjectPathInput,
    type ProjectCompareRow,
    type ProjectSummary,
  } from '../../lib/editor/api';
  import { modalA11y } from '../../lib/editor/modalA11y';

  interface Props {
    open: boolean;
    /** 현재 작업 요약. 미저장 변경(dirty) 판정과 전후 대조 기준. */
    current: ProjectSummary | null;
    /** 저장 후 진행 선택 시 호출. 실패하면 throw. */
    onSave: () => Promise<void>;
    /** 프로젝트 JSON 경로 열기. 성공 시 전후 대조 행 반환, 실패 시 throw(이전 작업 보존). */
    onOpenPath: (path: string) => Promise<ProjectCompareRow[]>;
    /** 저장소에서 재개(마지막 저장 세대 다시 읽기). 성공 시 전후 대조 행 반환. */
    onResumeStore: () => Promise<ProjectCompareRow[]>;
    onClose: () => void;
  }

  let { open, current, onSave, onOpenPath, onResumeStore, onClose }: Props = $props();

  let pathInput = $state('');
  let busy = $state(false);
  let errorHeadline = $state<string | null>(null);
  let errorDetail = $state<string | null>(null);
  let resultTitle = $state<string | null>(null);
  let resultRows = $state<ProjectCompareRow[] | null>(null);
  // 미저장 변경이 있을 때 사용자가 명시적으로 고르기 전에는 어떤 전환도 실행하지 않는다.
  let pendingAction = $state<{ kind: 'open'; path: string } | { kind: 'resume' } | null>(null);

  $effect(() => {
    if (open) {
      errorHeadline = null;
      errorDetail = null;
      resultTitle = null;
      resultRows = null;
      pendingAction = null;
      busy = false;
    }
  });

  function fail(err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    errorHeadline = classifyProjectOpenError(msg).headline;
    errorDetail = msg;
    resultTitle = null;
    resultRows = null;
  }

  async function run(action: { kind: 'open'; path: string } | { kind: 'resume' }) {
    busy = true;
    errorHeadline = null;
    errorDetail = null;
    try {
      const rows =
        action.kind === 'open' ? await onOpenPath(action.path) : await onResumeStore();
      resultRows = rows;
      resultTitle =
        action.kind === 'open'
          ? '프로젝트 JSON을 열었습니다'
          : '저장소에서 재개했습니다 (마지막 저장 세대)';
    } catch (err) {
      fail(err);
    } finally {
      busy = false;
      pendingAction = null;
    }
  }

  function request(action: { kind: 'open'; path: string } | { kind: 'resume' }) {
    if (busy) return;
    if (current?.dirty) {
      pendingAction = action;
      return;
    }
    void run(action);
  }

  function requestOpen() {
    const invalid = validateProjectPathInput(pathInput);
    if (invalid) {
      errorHeadline = invalid;
      errorDetail = null;
      return;
    }
    request({ kind: 'open', path: pathInput.trim() });
  }

  async function saveThenRun() {
    if (!pendingAction || busy) return;
    const action = pendingAction;
    busy = true;
    try {
      await onSave();
    } catch (err) {
      busy = false;
      pendingAction = null;
      fail(err);
      return;
    }
    busy = false;
    await run(action);
  }
</script>

{#if open}
  <div class="modal-backdrop" role="presentation">
    <div
      class="open-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-open-title"
      use:modalA11y={{ onEscape: () => !busy && onClose() }}
      data-testid="project-open-dialog"
    >
      <header class="modal-head">
        <h3 id="project-open-title">작업 열기 · 재개</h3>
        <button type="button" class="close-btn" onclick={onClose} disabled={busy}>닫기</button>
      </header>

      {#if current}
        <p class="current-line" data-testid="project-open-current">
          현재 작업: <strong>{current.name}</strong> · rev {current.rev} · 클립 {current.clipCount} ·
          잠금 {current.lockCount} ·
          {current.dirty ? '미저장 변경 있음' : '저장 동기화됨'}
        </p>
      {/if}

      {#if pendingAction}
        <section class="warn-box" role="alert" data-testid="project-open-dirty-guard">
          <strong>미저장 변경이 있습니다.</strong>
          <p>
            {pendingAction.kind === 'resume'
              ? '저장소에서 재개하면 마지막 저장 이후의 변경은 버려집니다.'
              : '다른 프로젝트를 열면 현재 작업의 미저장 변경은 저장되지 않은 채 전환됩니다.'}
          </p>
          <div class="actions-row">
            <button type="button" class="primary-btn" disabled={busy} onclick={saveThenRun}>
              저장 후 진행
            </button>
            <button
              type="button"
              class="danger-btn"
              disabled={busy}
              onclick={() => pendingAction && run(pendingAction)}
            >
              저장하지 않고 진행
            </button>
            <button
              type="button"
              class="close-btn"
              disabled={busy}
              onclick={() => (pendingAction = null)}
            >
              취소 (현재 작업 유지)
            </button>
          </div>
        </section>
      {/if}

      <section class="option-box">
        <h4>저장소에서 재개</h4>
        <p>
          디스크 저장소의 마지막 저장 세대를 다시 읽어 현재 작업을 그 상태로 되돌립니다. 앱을
          재시작한 뒤 이어서 작업할 때와 같은 경로입니다. 파일 선택은 없습니다.
        </p>
        <button
          type="button"
          class="primary-btn"
          disabled={busy || !current}
          onclick={() => request({ kind: 'resume' })}
          data-testid="project-resume-store-btn"
        >
          {busy ? '처리 중…' : '저장소에서 재개'}
        </button>
      </section>

      <section class="option-box">
        <h4>프로젝트 JSON 불러오기</h4>
        <p>
          승인된 몬타컷 프로젝트 JSON 파일을 새 작업으로 엽니다. 영상·음원 파일은 열 수
          없습니다. 열기에 실패하면 현재 작업은 그대로 유지됩니다.
        </p>
        <label class="path-label">
          <span>프로젝트 JSON 경로</span>
          <input
            type="text"
            bind:value={pathInput}
            disabled={busy}
            placeholder="/path/to/project.json"
            data-testid="project-open-path-input"
            onkeydown={(ev) => {
              if (ev.key === 'Enter') requestOpen();
            }}
          />
        </label>
        <button
          type="button"
          class="primary-btn"
          disabled={busy}
          onclick={requestOpen}
          data-testid="project-open-path-btn"
        >
          {busy ? '여는 중…' : 'JSON 열기'}
        </button>
      </section>

      {#if errorHeadline}
        <section class="error-box" role="alert" data-testid="project-open-error">
          <strong>{errorHeadline}</strong>
          <p>이전 작업은 그대로 유지됩니다. 경로를 고쳐 다시 시도하거나 취소하세요.</p>
          {#if errorDetail}<pre>{errorDetail}</pre>{/if}
        </section>
      {/if}

      {#if resultRows}
        <section class="result-box" data-testid="project-open-result">
          <strong>{resultTitle}</strong>
          <table>
            <thead>
              <tr><th>항목</th><th>이전</th><th>이후</th></tr>
            </thead>
            <tbody>
              {#each resultRows as row (row.label)}
                <tr class:changed={row.changed}>
                  <td>{row.label}</td>
                  <td>{row.before}</td>
                  <td>{row.after}{row.changed ? ' (변경)' : ''}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <button type="button" class="primary-btn" onclick={onClose}>편집 계속하기</button>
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
  .open-dialog {
    width: min(640px, 94vw);
    max-height: 92vh;
    overflow-y: auto;
    background: #141925;
    border: 1px solid #3b4c6b;
    border-radius: 10px;
    padding: 16px;
    color: #e2e8f0;
    display: grid;
    gap: 12px;
    font-size: 12px;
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
  .current-line {
    margin: 0;
    color: #cbd5e1;
  }
  .option-box,
  .warn-box,
  .error-box,
  .result-box {
    border: 1px solid #334155;
    border-radius: 8px;
    padding: 10px;
    display: grid;
    gap: 8px;
  }
  .option-box h4 {
    margin: 0;
    font-size: 13px;
  }
  .option-box p,
  .warn-box p,
  .error-box p {
    margin: 0;
    color: #94a3b8;
    line-height: 1.5;
  }
  .warn-box {
    background: #2c1f08;
    border-color: var(--mc-tungsten-amber, #f2a33c);
  }
  .error-box {
    background: #2c1418;
    border-color: #b91c1c;
  }
  .error-box pre {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-all;
    color: #fca5a5;
    font-size: 11px;
  }
  .result-box {
    background: #11241c;
    border-color: #2e6b4e;
  }
  .result-box table {
    border-collapse: collapse;
    width: 100%;
  }
  .result-box th,
  .result-box td {
    text-align: left;
    padding: 3px 6px;
    border-bottom: 1px solid #263145;
  }
  .result-box tr.changed td {
    color: var(--mc-tungsten-amber, #f2a33c);
  }
  .path-label {
    display: grid;
    gap: 4px;
  }
  .path-label input {
    background: #0d111a;
    color: #e2e8f0;
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 6px 8px;
    font-size: 12px;
  }
  .actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .primary-btn {
    background: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 6px;
    padding: 5px 12px;
    cursor: pointer;
    justify-self: start;
  }
  .danger-btn {
    background: #7f1d1d;
    color: #fecaca;
    border: 1px solid #b91c1c;
    border-radius: 6px;
    padding: 5px 12px;
    cursor: pointer;
  }
  .close-btn {
    background: #232d40;
    color: #e2e8f0;
    border: 1px solid #475569;
    border-radius: 6px;
    padding: 4px 10px;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  button:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--mc-tungsten-amber, #f2a33c);
    outline-offset: 1px;
  }
</style>
