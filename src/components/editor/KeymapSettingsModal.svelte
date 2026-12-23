<script lang="ts">
  import {
    eventToBinding,
    formatBindingBadge,
    resolveEffectiveKeymap,
    validateKeymap,
  } from '../../lib/editor/keymap';
  import { detectHostOs } from '../../lib/editor/hostPlatform';
  import { modalA11y } from '../../lib/editor/modalA11y';
  import {
    ACTION_CATALOG,
    PRESET_LABELS,
    type ActionId,
    type KeyBinding,
    type PresetId,
  } from '../../lib/editor/keymapPresets';

  interface Props {
    open: boolean;
    preset: PresetId;
    overrides: Partial<Record<ActionId, KeyBinding | null>>;
    onApply: (preset: PresetId, overrides: Partial<Record<ActionId, KeyBinding | null>>) => void;
    onClose: () => void;
  }

  let { open, preset, overrides, onApply, onClose }: Props = $props();
  const hostOs = detectHostOs();

  let draftPreset = $state<PresetId>('fcp');
  let draftOverrides = $state<Partial<Record<ActionId, KeyBinding | null>>>({});
  let capturingActionId = $state<ActionId | null>(null);
  let conflictMessage = $state<string | null>(null);

  $effect(() => {
    if (open) {
      draftPreset = preset;
      draftOverrides = { ...overrides };
      capturingActionId = null;
      conflictMessage = null;
    }
  });

  const effective = $derived(resolveEffectiveKeymap(draftPreset, draftOverrides, hostOs));
  const conflicts = $derived(validateKeymap(effective, hostOs));

  function handlePresetChange(next: PresetId) {
    draftPreset = next;
    conflictMessage = null;
  }

  function handleCaptureKeydown(ev: KeyboardEvent, actionId: ActionId) {
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.code === 'Escape') {
      capturingActionId = null;
      return;
    }
    const candidate = eventToBinding(ev, hostOs);
    const trial = resolveEffectiveKeymap(
      draftPreset,
      {
        ...draftOverrides,
        [actionId]: candidate,
      },
      hostOs
    );
    const trialConflicts = validateKeymap(trial, hostOs);
    if (trialConflicts.length > 0) {
      const c = trialConflicts[0];
      conflictMessage =
        c.reason === 'os_reserved'
          ? `OS 예약 키 금지: ${formatBindingBadge(candidate, hostOs)}`
          : `충돌 차단 (${formatBindingBadge(candidate, hostOs)}): ${c.actionIds.join(', ')}`;
      return;
    }
    draftOverrides = { ...draftOverrides, [actionId]: candidate };
    capturingActionId = null;
    conflictMessage = null;
  }

  function clearOverride(actionId: ActionId) {
    const next = { ...draftOverrides };
    delete next[actionId];
    draftOverrides = next;
    conflictMessage = null;
  }

  function commitKeymap() {
    if (conflicts.length > 0) return;
    onApply(draftPreset, draftOverrides);
    onClose();
  }
</script>

{#if open}
  <div class="modal-backdrop" role="presentation">
    <div
      class="keymap-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="keymap-modal-title"
      use:modalA11y={{ onEscape: onClose }}
      data-testid="keymap-modal"
    >
      <header class="modal-header">
        <div>
          <h3 id="keymap-modal-title">단축키 프리셋 & 커스텀 매핑 (`montacut.keymap.v1`)</h3>
          <p class="sub">
            DR-01 불변: 프리셋 전환은 바인딩만 바꾸며 magnetic_mode(OFF)와 비리플 삭제(ACT-17)를 변경하지 않습니다.
          </p>
        </div>
        <div class="preset-tabs">
          {#each ['fcp', 'premiere', 'resolve', 'capcut'] as PresetId[] as pid}
            <button
              type="button"
              class="preset-btn"
              class:active={draftPreset === pid}
              onclick={() => handlePresetChange(pid)}
            >
              {PRESET_LABELS[pid]}
            </button>
          {/each}
        </div>
      </header>

      <div class="status-strip" class:error={conflicts.length > 0 || conflictMessage !== null}>
        {#if conflictMessage}
          <span>{conflictMessage}</span>
        {:else if conflicts.length > 0}
          <span>충돌 {conflicts.length}건 감지 — 저장 차단됨</span>
        {:else}
          <span>충돌 0건 검증 통과 ({ACTION_CATALOG.length}개 동작)</span>
        {/if}
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ID</th>
              <th>동작</th>
              <th>대응 코어 명령</th>
              <th>물리 키 바인딩</th>
              <th>작업</th>
            </tr>
          </thead>
          <tbody>
            {#each ACTION_CATALOG as item (item.id)}
              <tr>
                <td><code>{item.id}</code></td>
                <td>{item.labelKo}</td>
                <td><code>{item.coreCommandLabel}</code></td>
                <td>
                  {#if capturingActionId === item.id}
                    <input
                      type="text"
                      readonly
                      value="새 단축키 입력 (Esc 취소)..."
                      class="capture-box"
                      onkeydown={(e) => handleCaptureKeydown(e, item.id)}
                    />
                  {:else}
                    <kbd>{formatBindingBadge(effective[item.id], hostOs)}</kbd>
                  {/if}
                </td>
                <td>
                  <button
                    type="button"
                    class="small-btn"
                    onclick={() => {
                      capturingActionId = item.id;
                      conflictMessage = null;
                    }}
                  >
                    변경
                  </button>
                  {#if Object.prototype.hasOwnProperty.call(draftOverrides, item.id)}
                    <button
                      type="button"
                      class="small-btn"
                      onclick={() => clearOverride(item.id)}
                    >
                      기본복원
                    </button>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      <footer class="modal-footer">
        <button
          type="button"
          class="small-btn"
          onclick={() => {
            draftOverrides = {};
            conflictMessage = null;
          }}
        >
          모든 커스텀 초기화
        </button>
        <div class="right-btns">
          <button type="button" class="small-btn" onclick={onClose}>취소</button>
          <button
            type="button"
            class="primary-btn"
            disabled={conflicts.length > 0}
            onclick={commitKeymap}
          >
            keymap.user.json 저장
          </button>
        </div>
      </footer>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(6, 9, 15, 0.78);
    display: grid;
    place-items: center;
    z-index: 65;
  }
  .keymap-modal {
    width: min(860px, 94vw);
    max-height: 86vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: #141a26;
    border: 1px solid #334155;
    border-radius: 10px;
    padding: 16px;
    color: #e2e8f0;
  }
  .modal-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
  }
  .modal-header h3 {
    margin: 0;
    font-size: 15px;
  }
  .sub {
    margin: 4px 0 0;
    font-size: 11px;
    color: #94a3b8;
  }
  .preset-tabs {
    display: flex;
    gap: 6px;
  }
  .preset-btn {
    background: #1f293b;
    color: #cbd5e1;
    border: 1px solid #334155;
    border-radius: 6px;
    padding: 5px 10px;
    font-size: 12px;
    cursor: pointer;
  }
  .preset-btn.active {
    background: var(--mc-tungsten-amber, #f2a33c);
    border-color: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
  }
  .status-strip {
    padding: 6px 10px;
    border-radius: 6px;
    background: #0d261a;
    border: 1px solid var(--mc-ok, #57c98a);
    font-size: 12px;
    color: var(--mc-ok, #57c98a);
  }
  .status-strip.error {
    background: #2f1418;
    border-color: var(--mc-danger, #ef6b6b);
    color: #fecaca;
  }
  .table-wrap {
    flex: 1;
    overflow: auto;
    border: 1px solid #263145;
    border-radius: 6px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  th,
  td {
    padding: 6px 8px;
    border-bottom: 1px solid #1e293b;
    text-align: left;
  }
  th {
    position: sticky;
    top: 0;
    background: #0f141e;
    color: #94a3b8;
  }
  kbd {
    background: #0f172a;
    border: 1px solid #3b4b66;
    border-radius: 4px;
    padding: 2px 6px;
    font-size: 11px;
  }
  .capture-box {
    background: var(--mc-tungsten-amber-soft, rgba(242, 163, 60, 0.14));
    color: #fff;
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 4px;
    padding: 2px 6px;
    font-size: 11px;
  }
  .small-btn {
    background: #232d40;
    color: #e2e8f0;
    border: 1px solid #3b4b66;
    border-radius: 4px;
    padding: 3px 8px;
    font-size: 11px;
    cursor: pointer;
  }
  .primary-btn {
    background: var(--mc-tungsten-amber, #f2a33c);
    color: var(--mc-neutral-950, #0a0c0f);
    border: 1px solid var(--mc-tungsten-amber, #f2a33c);
    border-radius: 5px;
    padding: 6px 12px;
    font-size: 12px;
    cursor: pointer;
  }
  .primary-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .modal-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .right-btns {
    display: flex;
    gap: 8px;
  }
</style>
